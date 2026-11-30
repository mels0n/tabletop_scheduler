import { describe, it, expect, vi, beforeEach } from 'vitest';
import { deleteEvent, updateManagerHandle } from '@/features/event-management/server/actions';
import prisma from '@/shared/lib/prisma';
import { verifyEventAdmin } from '@/features/auth/server/verify';

// Mock Dependencies
vi.mock('@/shared/lib/prisma');
vi.mock('@/features/auth/server/verify', () => {
    const verifyEventAdmin = vi.fn();
    // Tests model owner == admin: the one mocked check backs both.
    return { verifyEventAdmin, verifyEventOwner: verifyEventAdmin };
});
vi.mock('@/features/telegram', () => ({
    sendTelegramMessage: vi.fn(),
    unpinChatMessage: vi.fn(),
}));

// Cast mocks
const mockVerifyAdmin = verifyEventAdmin as unknown as ReturnType<typeof vi.fn>;
const mockPrisma = prisma as unknown as { event: { findUnique: ReturnType<typeof vi.fn>, update: ReturnType<typeof vi.fn>, delete: ReturnType<typeof vi.fn> }, $transaction: ReturnType<typeof vi.fn> };

describe('Event Management Actions', () => {
    beforeEach(() => {
        vi.resetAllMocks();
    });

    describe('deleteEvent', () => {
        it('should return unauthorized if verifyEventAdmin fails', async () => {
            mockVerifyAdmin.mockResolvedValue(false);
            const result = await deleteEvent('slug');
            expect(result).toEqual({ error: "Unauthorized" });
        });

        it('should return error if event not found', async () => {
            mockVerifyAdmin.mockResolvedValue(true);
            mockPrisma.event.findUnique.mockResolvedValue(null);

            const result = await deleteEvent('slug');
            expect(result).toEqual({ error: "Event not found" });
        });

        it('should delete the event with a single cascading delete if found', async () => {
            mockVerifyAdmin.mockResolvedValue(true);
            mockPrisma.event.findUnique.mockResolvedValue({ id: 1, title: 'Test Event', slug: 'slug' });
            mockPrisma.event.delete.mockResolvedValue({ id: 1 });

            const result = await deleteEvent('slug');
            expect(result).toEqual({ success: true });
            expect(mockPrisma.event.delete).toHaveBeenCalledWith({ where: { id: 1 } });
        });
    });

    describe('updateManagerHandle', () => {
        it('should enforce handle length', async () => {
            mockVerifyAdmin.mockResolvedValue(true);
            const result = await updateManagerHandle('slug', 'a');
            expect(result.error).toContain('at least 2 characters');
        });

        it('stores the handle canonicalized without @ (accepts input with or without @)', async () => {
            mockVerifyAdmin.mockResolvedValue(true);
            await updateManagerHandle('slug', '@Chris');

            expect(mockPrisma.event.update).toHaveBeenCalledWith(expect.objectContaining({
                data: { managerTelegram: 'chris' }
            }));
        });
    });
});
