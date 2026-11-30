import { describe, it, expect, vi, beforeEach } from 'vitest';
import prisma from '@/shared/lib/prisma';
import { sendDirectMessage } from '@/features/notifications';
import { recoverCoManagerLink } from './co-manager-recovery';

vi.mock('server-only', () => ({}));
vi.mock('@/shared/lib/prisma');
vi.mock('@/shared/lib/url', () => ({ getBaseUrl: vi.fn(() => 'https://tt.example') }));
vi.mock('@/features/auth/server/verify', () => ({ requireEventOwner: vi.fn(), resolveEventAccess: vi.fn() }));
vi.mock('@/features/notifications', () => ({
    sendDirectMessage: vi.fn(),
    isDelivered: (r: { telegram: { status: string }; discord: { status: string } }) =>
        r.telegram.status === 'sent' || r.discord.status === 'sent',
}));

const mockPrisma = prisma as unknown as {
    event: { update: ReturnType<typeof vi.fn>; updateMany: ReturnType<typeof vi.fn> };
    eventCoManager: {
        findMany: ReturnType<typeof vi.fn>;
        updateMany: ReturnType<typeof vi.fn>;
        update: ReturnType<typeof vi.fn>;
    };
    loginToken: {
        findFirst: ReturnType<typeof vi.fn>;
        create: ReturnType<typeof vi.fn>;
        count: ReturnType<typeof vi.fn>;
        deleteMany: ReturnType<typeof vi.fn>;
    };
};
const cm = mockPrisma.eventCoManager;
const mockSend = sendDirectMessage as unknown as ReturnType<typeof vi.fn>;

const event = { id: 7, slug: 'abc', title: 'Game Night' };
const skipped = { status: 'skipped', reason: 'not_linked' };
const sent = { status: 'sent', messageId: '1' };
const failed = { status: 'failed', error: 'blocked' };

const sam = { id: 'cm1', chatId: '555', telegramHandle: 'sam_gm', discordId: null, discordUsername: null };
const kim = { id: 'cm2', chatId: null, telegramHandle: null, discordId: '123456789012345678', discordUsername: 'Kim' };

beforeEach(() => {
    vi.resetAllMocks();
    cm.findMany.mockResolvedValue([sam, kim]);
    mockPrisma.loginToken.findFirst.mockResolvedValue(null);
    mockPrisma.loginToken.create.mockResolvedValue({});
    mockPrisma.loginToken.count.mockResolvedValue(1);
    mockPrisma.loginToken.deleteMany.mockResolvedValue({ count: 1 });
    mockSend.mockResolvedValue({ telegram: sent, discord: skipped });
});

describe('recoverCoManagerLink', () => {
    it('DMs a 15-minute login link to the matched platform and never rotates anything', async () => {
        const res = await recoverCoManagerLink(event, '@Sam_GM', 'telegram');

        expect(res).toEqual({ status: 'sent', message: 'Login link sent to your Telegram DMs!' });
        expect(mockSend).toHaveBeenCalledTimes(1);
        const [target, message, , options] = mockSend.mock.calls[0];
        expect(target).toEqual({ telegramChatId: '555', discordUserId: null });
        expect(options).toEqual({ respectOptOut: false });
        expect(message.html).toMatch(/https:\/\/tt\.example\/auth\/login\?token=[0-9A-Za-z]+/);
        expect(message.html).toContain('https://tt.example/e/abc/manage');
        expect(message.html).not.toContain('/api/event/abc/auth');

        // The login token carries only the matched identity; the co-manager row is untouched.
        expect(mockPrisma.loginToken.create.mock.calls[0][0].data).toMatchObject({ chatId: '555', discordId: null });
        expect(cm.updateMany).not.toHaveBeenCalled();
        expect(cm.update).not.toHaveBeenCalled();
    });

    it('never touches the event row, so the owner admin token cannot rotate', async () => {
        await recoverCoManagerLink(event, 'sam_gm');

        expect(mockPrisma.event.update).not.toHaveBeenCalled();
        expect(mockPrisma.event.updateMany).not.toHaveBeenCalled();
    });

    it('mints a token only for the matched co-manager when several are linked', async () => {
        await recoverCoManagerLink(event, 'kim', 'discord');

        expect(mockPrisma.loginToken.create).toHaveBeenCalledTimes(1);
        expect(mockPrisma.loginToken.create.mock.calls[0][0].data).toMatchObject({
            discordId: '123456789012345678',
            chatId: null,
        });
        expect(mockSend.mock.calls[0][0]).toEqual({ telegramChatId: null, discordUserId: '123456789012345678' });
    });

    it('returns null, sends nothing and mints nothing when no co-manager matches', async () => {
        expect(await recoverCoManagerLink(event, 'mallory')).toBeNull();
        expect(await recoverCoManagerLink(event, '   ')).toBeNull();

        expect(mockSend).not.toHaveBeenCalled();
        expect(mockPrisma.loginToken.create).not.toHaveBeenCalled();
    });

    it('does not match a handle on the other platform than the one chosen', async () => {
        expect(await recoverCoManagerLink(event, 'sam_gm', 'discord')).toBeNull();
        expect(await recoverCoManagerLink(event, 'kim', 'telegram')).toBeNull();

        expect(mockSend).not.toHaveBeenCalled();
    });

    it('ignores a handle whose account was unlinked (no chat id on the row)', async () => {
        cm.findMany.mockResolvedValue([{ ...sam, chatId: null }]);

        expect(await recoverCoManagerLink(event, 'sam_gm', 'telegram')).toBeNull();
        expect(mockSend).not.toHaveBeenCalled();
    });

    it('looks only at co-managers of the event it was given', async () => {
        await recoverCoManagerLink(event, 'sam_gm');

        expect(cm.findMany.mock.calls[0][0].where.eventId).toBe(7);
    });

    it('reports undelivered when the DM failed', async () => {
        mockSend.mockResolvedValue({ telegram: failed, discord: skipped });

        expect(await recoverCoManagerLink(event, 'sam_gm')).toEqual({ status: 'undelivered' });
        expect(cm.updateMany).not.toHaveBeenCalled();
    });

    it('refuses inside the cooldown of another link-minting path for that identity', async () => {
        mockPrisma.loginToken.findFirst.mockResolvedValue({ token: 'recent' });

        await expect(recoverCoManagerLink(event, 'sam_gm', 'telegram')).rejects.toMatchObject({ status: 429 });
        expect(mockSend).not.toHaveBeenCalled();
        expect(mockPrisma.loginToken.create).not.toHaveBeenCalled();
    });

    it('refuses and deletes its token when a concurrent request got there first', async () => {
        mockPrisma.loginToken.count.mockResolvedValue(2);

        await expect(recoverCoManagerLink(event, 'sam_gm', 'telegram')).rejects.toMatchObject({ status: 429 });
        expect(mockPrisma.loginToken.deleteMany).toHaveBeenCalled();
        expect(mockSend).not.toHaveBeenCalled();
    });

    it('uses no em dashes in the DM', async () => {
        await recoverCoManagerLink(event, 'sam_gm');

        expect(mockSend.mock.calls[0][1].html).not.toContain(String.fromCharCode(0x2014));
    });
});
