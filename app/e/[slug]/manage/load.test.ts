import { describe, it, expect, vi, beforeEach } from 'vitest';
import prisma from '@/shared/lib/prisma';
import { resolveEventAccess } from '@/features/auth';
import { getBotUsername } from '@/features/telegram';
import { loadManagePage, manageEventSelect } from './load';

vi.mock('@/shared/lib/prisma');
vi.mock('@/features/auth', () => ({ resolveEventAccess: vi.fn() }));
// The real slice index pulls in server code; the page only needs the co-manager model from it.
vi.mock('@/features/event-management', async () => await import('@/features/event-management/model/co-managers'));
vi.mock('@/features/telegram', () => ({ getBotUsername: vi.fn() }));

const mockPrisma = prisma as unknown as {
    event: { findUnique: ReturnType<typeof vi.fn> };
    eventCoManager: { findMany: ReturnType<typeof vi.fn> };
};

beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(getBotUsername).mockResolvedValue('SomeBot');
    mockPrisma.event.findUnique.mockResolvedValue({ id: 1 });
    mockPrisma.eventCoManager.findMany.mockResolvedValue([]);
});

describe('loadManagePage', () => {
    it('starts the event query before the admin check resolves', async () => {
        let resolveAdmin!: (v: { role: 'owner' }) => void;
        vi.mocked(resolveEventAccess).mockReturnValue(new Promise(r => { resolveAdmin = r; }));
        const pending = loadManagePage('evt');
        await Promise.resolve();
        expect(mockPrisma.event.findUnique).toHaveBeenCalledWith(expect.objectContaining({ where: { slug: 'evt' } }));
        resolveAdmin({ role: 'owner' });
        await pending;
    });

    it('returns { isAdmin: false } and no event when the admin check fails', async () => {
        vi.mocked(resolveEventAccess).mockResolvedValue(false);
        expect(await loadManagePage('evt')).toEqual({ isAdmin: false });
    });

    it('returns the event and bot name for the owner', async () => {
        vi.mocked(resolveEventAccess).mockResolvedValue({ role: 'owner' });
        expect(await loadManagePage('evt')).toEqual({
            isAdmin: true,
            event: { id: 1 },
            botUsername: 'SomeBot',
            coManagers: [],
            viewerRole: 'owner',
            viewerCoManagerId: null,
        });
    });

    it('returns co-managers as DTOs without the hash or platform ids, and the viewer role', async () => {
        vi.mocked(resolveEventAccess).mockResolvedValue({ role: 'co-manager', coManagerId: 'cm1' });
        const createdAt = new Date('2026-01-01T00:00:00Z');
        mockPrisma.eventCoManager.findMany.mockResolvedValue([
            { id: 'cm1', name: 'Sam', chatId: '555', discordId: null, createdAt, lastUsedAt: null, addedById: null, participantId: null, participant: null },
        ]);
        const data = await loadManagePage('evt');
        expect(data).toMatchObject({ isAdmin: true, viewerRole: 'co-manager', viewerCoManagerId: 'cm1' });
        if (!data.isAdmin) throw new Error('expected admin');
        expect(data.coManagers).toEqual([
            {
                id: 'cm1', name: 'Sam', createdAt, lastUsedAt: null, hasTelegram: true, hasDiscord: false,
                addedByName: null, addedByViewer: false, addedCount: 0, canReissue: true, participantId: null, participantName: null,
            },
        ]);
        expect(JSON.stringify(data.coManagers)).not.toContain('555');
        expect(mockPrisma.eventCoManager.findMany).toHaveBeenCalledWith(
            expect.objectContaining({ where: { event: { slug: 'evt' } } }),
        );
    });

    it('falls back to TabletopSchedulerBot when the bot lookup returns null', async () => {
        vi.mocked(resolveEventAccess).mockResolvedValue({ role: 'owner' });
        vi.mocked(getBotUsername).mockResolvedValue(null);
        expect(await loadManagePage('evt')).toMatchObject({ isAdmin: true, botUsername: 'TabletopSchedulerBot' });
    });

    it('selects the vote and participant fields the page forwards to client components', () => {
        const votes = manageEventSelect.timeSlots.select.votes.select;
        expect(votes.participantId).toBe(true);
        expect(votes.participant.select.telegramId).toBe(true);
    });
});
