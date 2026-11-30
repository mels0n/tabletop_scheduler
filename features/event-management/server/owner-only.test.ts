import { describe, it, expect, vi, beforeEach } from 'vitest';
import { cookies, headers } from 'next/headers';
import prisma from '@/shared/lib/prisma';
import { hashToken } from '@/shared/lib/token';

// The real auth module runs here (only its data comes from the mocked database), so these tests
// prove that a co-manager's link is refused by every owner-only action and the owner's is not.
vi.mock('@/shared/lib/prisma');
vi.mock('@/features/notifications', () => ({
    sendDirectMessage: vi.fn(),
    isDelivered: () => false,
}));

import { updateManagerHandle } from './actions';
import { dmManagerLink, startTelegramRecovery } from './recovery';
import { generateManagerMagicLink, generateShortRecoveryToken } from './recovery-tokens';

const mockPrisma = prisma as unknown as {
    event: { findUnique: ReturnType<typeof vi.fn>; update: ReturnType<typeof vi.fn> };
    eventCoManager: { findFirst: ReturnType<typeof vi.fn> };
};

const OWNER_TOKEN = 'owner-link-token';
const CO_TOKEN = 'co-manager-link-token';

function useAdminCookie(token: string) {
    (cookies as unknown as ReturnType<typeof vi.fn>).mockResolvedValue({
        get: (name: string) => (name === 'tabletop_admin_evt' ? { name, value: token } : undefined),
    });
}

beforeEach(() => {
    vi.resetAllMocks();
    (headers as unknown as ReturnType<typeof vi.fn>).mockResolvedValue(new Headers());
    mockPrisma.event.findUnique.mockResolvedValue({
        id: 42,
        adminToken: hashToken(OWNER_TOKEN),
        managerChatId: null,
        managerDiscordId: null,
    });
    mockPrisma.event.update.mockResolvedValue({});
    mockPrisma.eventCoManager.findFirst.mockImplementation(async ({ where }: { where: { tokenHash?: string } }) =>
        where.tokenHash === hashToken(CO_TOKEN) ? { id: 'cm1' } : null);
});

describe('owner-only actions refuse a co-manager', () => {
    beforeEach(() => useAdminCookie(CO_TOKEN));

    it('generateManagerMagicLink does not rotate the owner token', async () => {
        await expect(generateManagerMagicLink('evt')).rejects.toMatchObject({ code: 'forbidden' });
        expect(mockPrisma.event.update).not.toHaveBeenCalled();
    });

    it('generateShortRecoveryToken does not mint a token', async () => {
        await expect(generateShortRecoveryToken('evt')).rejects.toMatchObject({ code: 'forbidden' });
        expect(mockPrisma.event.update).not.toHaveBeenCalled();
    });

    it('startTelegramRecovery is refused', async () => {
        expect(await startTelegramRecovery('evt')).toMatchObject({ code: 'forbidden' });
        expect(mockPrisma.event.update).not.toHaveBeenCalled();
    });

    it('dmManagerLink is refused', async () => {
        expect(await dmManagerLink('evt', 'telegram')).toMatchObject({ code: 'forbidden' });
    });

    it('updateManagerHandle does not change the owner handle', async () => {
        expect(await updateManagerHandle('evt', '@someone')).toEqual({ error: 'Unauthorized' });
        expect(mockPrisma.event.update).not.toHaveBeenCalled();
    });
});

describe('owner-only actions still work for the owner', () => {
    beforeEach(() => useAdminCookie(OWNER_TOKEN));

    it('rotates the owner link and mints a recovery token', async () => {
        await expect(generateManagerMagicLink('evt')).resolves.toMatch(/\/api\/event\/evt\/auth\?token=/);
        await expect(generateShortRecoveryToken('evt')).resolves.toMatch(/^[0-9A-Za-z]{22}$/);
    });

    it('updates the owner handle', async () => {
        expect(await updateManagerHandle('evt', '@someone')).toMatchObject({ success: true });
        expect(mockPrisma.event.update).toHaveBeenCalledWith({ where: { slug: 'evt' }, data: { managerTelegram: 'someone' } });
    });
});
