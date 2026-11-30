import { describe, it, expect, vi, beforeEach } from 'vitest';
import { checkManagerStatus } from './actions';
import prisma from '@/shared/lib/prisma';
import { verifyEventAdmin, verifyEventOwner } from '@/features/auth/server/verify';

vi.mock('@/shared/lib/prisma');
vi.mock('@/features/auth/server/verify', () => ({ verifyEventAdmin: vi.fn(), verifyEventOwner: vi.fn() }));
vi.mock('@/features/telegram', () => ({ unpinChatMessage: vi.fn(), editMessageText: vi.fn() }));

const mockPrisma = prisma as unknown as { event: { findUnique: ReturnType<typeof vi.fn> } };
const admin = vi.mocked(verifyEventAdmin);
const owner = vi.mocked(verifyEventOwner);

beforeEach(() => {
    vi.resetAllMocks();
    mockPrisma.event.findUnique.mockResolvedValue({ managerChatId: '555', managerTelegram: 'owner_handle' });
});

describe('checkManagerStatus', () => {
    it('returns the manager handle to the owner', async () => {
        owner.mockResolvedValue(true);
        expect(await checkManagerStatus('abc')).toEqual({ hasManagerChatId: true, handle: 'owner_handle' });
    });

    it('withholds the handle from a co-manager', async () => {
        owner.mockResolvedValue(false);
        admin.mockResolvedValue(true);
        expect(await checkManagerStatus('abc')).toEqual({ hasManagerChatId: true });
    });

    it('withholds the handle from the public', async () => {
        owner.mockResolvedValue(false);
        expect(await checkManagerStatus('abc')).toEqual({ hasManagerChatId: true });
    });
});
