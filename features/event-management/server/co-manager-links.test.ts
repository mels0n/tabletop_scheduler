import { describe, it, expect, vi, beforeEach } from 'vitest';
import prisma from '@/shared/lib/prisma';
import { resolveEventAccess } from '@/features/auth/server/verify';
import { linkCoManagerDiscord } from './co-manager-links';

vi.mock('server-only', () => ({}));
vi.mock('@/shared/lib/prisma');
vi.mock('@/features/auth/server/verify', () => ({ resolveEventAccess: vi.fn() }));

const mockPrisma = prisma as unknown as {
    event: { findUnique: ReturnType<typeof vi.fn>; update: ReturnType<typeof vi.fn>; updateMany: ReturnType<typeof vi.fn> };
    eventCoManager: { findFirst: ReturnType<typeof vi.fn>; updateMany: ReturnType<typeof vi.fn> };
};
const cm = mockPrisma.eventCoManager;
const access = vi.mocked(resolveEventAccess);

const USER = { id: '555555555555555555', username: 'Mallory' };

beforeEach(() => {
    vi.resetAllMocks();
    access.mockResolvedValue({ role: 'co-manager', coManagerId: 'cm1' });
    mockPrisma.event.findUnique.mockResolvedValue({ id: 42 });
    cm.findFirst.mockResolvedValue(null);
    cm.updateMany.mockResolvedValue({ count: 1 });
});

describe('linkCoManagerDiscord', () => {
    it('writes the Discord account onto the signed-in co-manager row, scoped to the event', async () => {
        expect(await linkCoManagerDiscord('evt', USER)).toBe(true);

        expect(cm.updateMany).toHaveBeenCalledWith({
            where: { id: 'cm1', eventId: 42 },
            data: { discordId: USER.id, discordUsername: 'Mallory' },
        });
    });

    it('never writes the event, so the owner Discord fields stay untouched', async () => {
        await linkCoManagerDiscord('evt', USER);

        expect(mockPrisma.event.update).not.toHaveBeenCalled();
        expect(mockPrisma.event.updateMany).not.toHaveBeenCalled();
    });

    it('does nothing for the owner', async () => {
        access.mockResolvedValue({ role: 'owner' });

        expect(await linkCoManagerDiscord('evt', USER)).toBe(false);
        expect(cm.updateMany).not.toHaveBeenCalled();
    });

    it('does nothing for a caller who is not a manager at all', async () => {
        access.mockResolvedValue(false);

        expect(await linkCoManagerDiscord('evt', USER)).toBe(false);
        expect(cm.updateMany).not.toHaveBeenCalled();
    });

    it('refuses an account already linked to another co-manager of the same event', async () => {
        cm.findFirst.mockResolvedValue({ id: 'cm2' });

        expect(await linkCoManagerDiscord('evt', USER)).toBe(false);
        expect(cm.findFirst).toHaveBeenCalledWith(
            expect.objectContaining({ where: { eventId: 42, discordId: USER.id, NOT: { id: 'cm1' } } }),
        );
        expect(cm.updateMany).not.toHaveBeenCalled();
    });

    it('maps a unique-index violation (a concurrent link of the same account) to the refusal', async () => {
        cm.updateMany.mockRejectedValue(Object.assign(new Error('unique'), { name: 'PrismaClientKnownRequestError', code: 'P2002' }));

        expect(await linkCoManagerDiscord('evt', USER)).toBe(false);
    });

    it('still throws any other database failure', async () => {
        cm.updateMany.mockRejectedValue(new Error('db down'));

        await expect(linkCoManagerDiscord('evt', USER)).rejects.toThrow('db down');
    });

    it('reports false when the event is gone or the row vanished', async () => {
        mockPrisma.event.findUnique.mockResolvedValue(null);
        expect(await linkCoManagerDiscord('evt', USER)).toBe(false);

        mockPrisma.event.findUnique.mockResolvedValue({ id: 42 });
        cm.updateMany.mockResolvedValue({ count: 0 });
        expect(await linkCoManagerDiscord('evt', USER)).toBe(false);
    });
});
