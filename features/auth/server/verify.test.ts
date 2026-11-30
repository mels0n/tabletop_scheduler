import { describe, it, expect, vi, beforeEach } from 'vitest';
import { cookies, headers } from 'next/headers';
import prisma from '@/shared/lib/prisma';
import { hashToken } from '@/shared/lib/token';
import { signValue } from '@/shared/lib/session';
import { ForbiddenError } from '@/shared/errors';
import { verifyEventAdmin, requireEventAdmin, requireEventOwner, verifyEventOwner, resolveEventAccess, isAdminToken } from './verify';

vi.mock('@/shared/lib/prisma');

const mockPrisma = prisma as unknown as {
    event: { findUnique: ReturnType<typeof vi.fn>; update: ReturnType<typeof vi.fn> };
    eventCoManager: { findFirst: ReturnType<typeof vi.fn> };
};

const RAW_TOKEN = 'raw-admin-token';
const MANAGER_DISCORD = '987654321098765432';
const MANAGER_CHAT = '555000111';

function useCookies(values: Record<string, string>) {
    (cookies as any).mockResolvedValue({
        get: (name: string) => (name in values ? { name, value: values[name] } : undefined),
    });
}

function useHeaders(values: Record<string, string> = {}) {
    (headers as any).mockResolvedValue(new Headers(values));
}

describe('verifyEventAdmin', () => {
    beforeEach(() => {
        vi.resetAllMocks();
        useHeaders();
        mockPrisma.event.findUnique.mockResolvedValue({
            adminToken: hashToken(RAW_TOKEN),
            managerChatId: MANAGER_CHAT,
            managerDiscordId: MANAGER_DISCORD,
        });
    });

    it('returns false with no cookies and does not query the database', async () => {
        useCookies({});
        expect(await verifyEventAdmin('my-slug')).toBe(false);
        expect(mockPrisma.event.findUnique).not.toHaveBeenCalled();
    });

    it('rejects an unsigned discord identity cookie equal to the manager ID', async () => {
        useCookies({ tabletop_user_discord_id: MANAGER_DISCORD });
        expect(await verifyEventAdmin('my-slug')).toBe(false);
    });

    it('accepts a signed discord identity cookie equal to the manager ID', async () => {
        useCookies({ tabletop_user_discord_id: signValue('identity:discord', MANAGER_DISCORD) });
        expect(await verifyEventAdmin('my-slug')).toBe(true);
    });

    it('rejects an unsigned telegram identity cookie and accepts a signed one', async () => {
        useCookies({ tabletop_user_chat_id: MANAGER_CHAT });
        expect(await verifyEventAdmin('my-slug')).toBe(false);
        useCookies({ tabletop_user_chat_id: signValue('identity:telegram', MANAGER_CHAT) });
        expect(await verifyEventAdmin('my-slug')).toBe(true);
    });

    it('rejects a signed identity that is not the manager', async () => {
        useCookies({ tabletop_user_discord_id: signValue('identity:discord', '111111111111111111') });
        expect(await verifyEventAdmin('my-slug')).toBe(false);
    });

    it('rejects an admin cookie equal to the stored hash', async () => {
        useCookies({ 'tabletop_admin_my-slug': hashToken(RAW_TOKEN) });
        expect(await verifyEventAdmin('my-slug')).toBe(false);
    });

    it('accepts the raw admin token', async () => {
        useCookies({ 'tabletop_admin_my-slug': RAW_TOKEN });
        expect(await verifyEventAdmin('my-slug')).toBe(true);
    });

    it('accepts a legacy plaintext adminToken row and upgrades it to the hash', async () => {
        mockPrisma.event.findUnique.mockResolvedValue({ adminToken: RAW_TOKEN, managerChatId: null, managerDiscordId: null });
        useCookies({ 'tabletop_admin_my-slug': RAW_TOKEN });
        expect(await verifyEventAdmin('my-slug')).toBe(true);
        expect(mockPrisma.event.update).toHaveBeenCalledWith({
            where: { slug: 'my-slug' },
            data: { adminToken: hashToken(RAW_TOKEN) },
        });
    });

    it('rejects a wrong token against a legacy plaintext row and leaves it untouched', async () => {
        mockPrisma.event.findUnique.mockResolvedValue({ adminToken: RAW_TOKEN, managerChatId: null, managerDiscordId: null });
        useCookies({ 'tabletop_admin_my-slug': 'not-the-token' });
        expect(await verifyEventAdmin('my-slug')).toBe(false);
        expect(mockPrisma.event.update).not.toHaveBeenCalled();
    });

    it('does not rewrite an already hashed row', async () => {
        useCookies({ 'tabletop_admin_my-slug': RAW_TOKEN });
        expect(await verifyEventAdmin('my-slug')).toBe(true);
        expect(mockPrisma.event.update).not.toHaveBeenCalled();
    });

    it('still admits a legacy row when the upgrade write fails', async () => {
        mockPrisma.event.findUnique.mockResolvedValue({ adminToken: RAW_TOKEN, managerChatId: null, managerDiscordId: null });
        mockPrisma.event.update.mockRejectedValue(new Error('db down'));
        useCookies({ 'tabletop_admin_my-slug': RAW_TOKEN });
        expect(await verifyEventAdmin('my-slug')).toBe(true);
    });

    it('returns false when the event does not exist', async () => {
        mockPrisma.event.findUnique.mockResolvedValue(null);
        useCookies({ 'tabletop_admin_my-slug': RAW_TOKEN });
        expect(await verifyEventAdmin('my-slug')).toBe(false);
    });

    it('does not accept another event\'s admin cookie', async () => {
        useCookies({ 'tabletop_admin_other-slug': RAW_TOKEN });
        expect(await verifyEventAdmin('my-slug')).toBe(false);
    });

    describe('admin token header (integrations)', () => {
        beforeEach(() => useCookies({}));

        it('accepts Authorization: Bearer <raw admin token> with no cookies', async () => {
            useHeaders({ authorization: `Bearer ${RAW_TOKEN}` });
            expect(await verifyEventAdmin('my-slug')).toBe(true);
            expect(mockPrisma.event.findUnique).toHaveBeenCalledWith(expect.objectContaining({ where: { slug: 'my-slug' } }));
        });

        it('accepts the scheme case-insensitively', async () => {
            useHeaders({ authorization: `bearer ${RAW_TOKEN}` });
            expect(await verifyEventAdmin('my-slug')).toBe(true);
        });

        it('accepts x-admin-token: <raw admin token>', async () => {
            useHeaders({ 'x-admin-token': RAW_TOKEN });
            expect(await verifyEventAdmin('my-slug')).toBe(true);
        });

        it('rejects a wrong bearer token', async () => {
            useHeaders({ authorization: 'Bearer not-the-token' });
            expect(await verifyEventAdmin('my-slug')).toBe(false);
        });

        it('rejects the stored hash presented as the token, in either header', async () => {
            useHeaders({ authorization: `Bearer ${hashToken(RAW_TOKEN)}` });
            expect(await verifyEventAdmin('my-slug')).toBe(false);
            useHeaders({ 'x-admin-token': hashToken(RAW_TOKEN) });
            expect(await verifyEventAdmin('my-slug')).toBe(false);
        });

        it('ignores a non-Bearer Authorization scheme', async () => {
            useHeaders({ authorization: `Basic ${RAW_TOKEN}` });
            expect(await verifyEventAdmin('my-slug')).toBe(false);
            expect(mockPrisma.event.findUnique).not.toHaveBeenCalled();
        });

        it('upgrades a legacy plaintext row matched through the header', async () => {
            mockPrisma.event.findUnique.mockResolvedValue({ adminToken: RAW_TOKEN, managerChatId: null, managerDiscordId: null });
            useHeaders({ authorization: `Bearer ${RAW_TOKEN}` });
            expect(await verifyEventAdmin('my-slug')).toBe(true);
            expect(mockPrisma.event.update).toHaveBeenCalledWith({
                where: { slug: 'my-slug' },
                data: { adminToken: hashToken(RAW_TOKEN) },
            });
        });

        it('admits a valid header even when the cookie holds a wrong token', async () => {
            useCookies({ 'tabletop_admin_my-slug': 'stale-token' });
            useHeaders({ authorization: `Bearer ${RAW_TOKEN}` });
            expect(await verifyEventAdmin('my-slug')).toBe(true);
        });
    });
});

describe('requireEventAdmin', () => {
    beforeEach(() => {
        vi.resetAllMocks();
        useHeaders();
        mockPrisma.event.findUnique.mockResolvedValue({
            adminToken: hashToken(RAW_TOKEN),
            managerChatId: null,
            managerDiscordId: MANAGER_DISCORD,
        });
    });

    it('throws ForbiddenError when not admin', async () => {
        useCookies({ tabletop_user_discord_id: MANAGER_DISCORD });
        await expect(requireEventAdmin('my-slug')).rejects.toBeInstanceOf(ForbiddenError);
    });

    it('resolves when admin', async () => {
        useCookies({ tabletop_user_discord_id: signValue('identity:discord', MANAGER_DISCORD) });
        await expect(requireEventAdmin('my-slug')).resolves.toBeUndefined();
    });
});

describe('isAdminToken', () => {
    it('matches only the hash of the raw token for a hashed row', () => {
        const stored = hashToken(RAW_TOKEN);
        expect(isAdminToken(RAW_TOKEN, stored)).toBe(true);
        expect(isAdminToken(stored, stored)).toBe(false);
        expect(isAdminToken('wrong', stored)).toBe(false);
        expect(isAdminToken(RAW_TOKEN, null)).toBe(false);
    });

    it('accepts the raw token for a legacy plaintext row, and nothing else', () => {
        expect(isAdminToken(RAW_TOKEN, RAW_TOKEN)).toBe(true);
        expect(isAdminToken('wrong', RAW_TOKEN)).toBe(false);
        expect(isAdminToken('raw-admin-toke', RAW_TOKEN)).toBe(false);
    });
});

describe('co-managers', () => {
    const CO_TOKEN = 'co-manager-link-token';
    const CO_ID = 'cm-id-1';
    const CO_CHAT = '777000222';
    const CO_DISCORD = '123456789012345678';
    const cm = mockPrisma.eventCoManager;

    beforeEach(() => {
        vi.resetAllMocks();
        useHeaders();
        mockPrisma.event.findUnique.mockResolvedValue({
            id: 42,
            adminToken: hashToken(RAW_TOKEN),
            managerChatId: MANAGER_CHAT,
            managerDiscordId: MANAGER_DISCORD,
        });
        // A row exists only for the hash of CO_TOKEN on event 42; anything else finds nothing.
        cm.findFirst.mockImplementation(async ({ where }: { where: { eventId: number; tokenHash?: string; OR?: Array<Record<string, string>> } }) => {
            if (where.eventId !== 42) return null;
            if (where.tokenHash) return where.tokenHash === hashToken(CO_TOKEN) ? { id: CO_ID } : null;
            if (where.OR?.some((c) => c.chatId === CO_CHAT || c.discordId === CO_DISCORD)) return { id: CO_ID };
            return null;
        });
    });

    it('grants the co-manager role to a cookie token that matches a row of this event', async () => {
        useCookies({ 'tabletop_admin_my-slug': CO_TOKEN });
        expect(await resolveEventAccess('my-slug')).toEqual({ role: 'co-manager', coManagerId: CO_ID });
        expect(await verifyEventAdmin('my-slug')).toBe(true);
        expect(cm.findFirst).toHaveBeenCalledWith(expect.objectContaining({ where: { eventId: 42, tokenHash: hashToken(CO_TOKEN) } }));
    });

    it('grants the co-manager role to a Bearer or x-admin-token header', async () => {
        useCookies({});
        useHeaders({ authorization: `Bearer ${CO_TOKEN}` });
        expect(await resolveEventAccess('my-slug')).toEqual({ role: 'co-manager', coManagerId: CO_ID });
        useHeaders({ 'x-admin-token': CO_TOKEN });
        expect(await resolveEventAccess('my-slug')).toEqual({ role: 'co-manager', coManagerId: CO_ID });
    });

    it('rejects a co-manager token that belongs to another event', async () => {
        mockPrisma.event.findUnique.mockResolvedValue({ id: 99, adminToken: hashToken(RAW_TOKEN), managerChatId: null, managerDiscordId: null });
        useCookies({ 'tabletop_admin_my-slug': CO_TOKEN });
        expect(await resolveEventAccess('my-slug')).toBe(false);
        expect(cm.findFirst).toHaveBeenCalledWith(expect.objectContaining({ where: { eventId: 99, tokenHash: hashToken(CO_TOKEN) } }));
    });

    it('rejects a revoked token (the row is gone)', async () => {
        cm.findFirst.mockResolvedValue(null);
        useCookies({ 'tabletop_admin_my-slug': CO_TOKEN });
        expect(await resolveEventAccess('my-slug')).toBe(false);
        expect(await verifyEventAdmin('my-slug')).toBe(false);
    });

    it('rejects the stored co-manager hash presented as the token', async () => {
        useCookies({ 'tabletop_admin_my-slug': hashToken(CO_TOKEN) });
        expect(await resolveEventAccess('my-slug')).toBe(false);
    });

    it('grants the co-manager role to a signed identity that matches a co-manager row', async () => {
        useCookies({ tabletop_user_chat_id: signValue('identity:telegram', CO_CHAT) });
        expect(await resolveEventAccess('my-slug')).toEqual({ role: 'co-manager', coManagerId: CO_ID });
        useCookies({ tabletop_user_discord_id: signValue('identity:discord', CO_DISCORD) });
        expect(await resolveEventAccess('my-slug')).toEqual({ role: 'co-manager', coManagerId: CO_ID });
    });

    it('ignores an unsigned identity cookie that equals a co-manager id', async () => {
        useCookies({ tabletop_user_chat_id: CO_CHAT });
        expect(await resolveEventAccess('my-slug')).toBe(false);
        expect(cm.findFirst).not.toHaveBeenCalled();
    });

    it('keeps the owner path first and unchanged: raw token, legacy plaintext (upgraded), identity', async () => {
        useCookies({ 'tabletop_admin_my-slug': RAW_TOKEN });
        expect(await resolveEventAccess('my-slug')).toEqual({ role: 'owner' });

        mockPrisma.event.findUnique.mockResolvedValue({ id: 42, adminToken: RAW_TOKEN, managerChatId: null, managerDiscordId: null });
        expect(await resolveEventAccess('my-slug')).toEqual({ role: 'owner' });
        expect(mockPrisma.event.update).toHaveBeenCalledWith({
            where: { slug: 'my-slug' },
            data: { adminToken: hashToken(RAW_TOKEN) },
        });

        mockPrisma.event.findUnique.mockResolvedValue({ id: 42, adminToken: hashToken(RAW_TOKEN), managerChatId: MANAGER_CHAT, managerDiscordId: null });
        useCookies({ tabletop_user_chat_id: signValue('identity:telegram', MANAGER_CHAT) });
        expect(await resolveEventAccess('my-slug')).toEqual({ role: 'owner' });
        expect(cm.findFirst).not.toHaveBeenCalled();
    });

    describe('requireEventOwner', () => {
        it('resolves for the owner', async () => {
            useCookies({ 'tabletop_admin_my-slug': RAW_TOKEN });
            await expect(requireEventOwner('my-slug')).resolves.toBeUndefined();
            expect(await verifyEventOwner('my-slug')).toBe(true);
        });

        it('throws ForbiddenError for a co-manager, who still passes requireEventAdmin', async () => {
            useCookies({ 'tabletop_admin_my-slug': CO_TOKEN });
            await expect(requireEventOwner('my-slug')).rejects.toBeInstanceOf(ForbiddenError);
            expect(await verifyEventOwner('my-slug')).toBe(false);
            await expect(requireEventAdmin('my-slug')).resolves.toBeUndefined();
        });

        it('throws ForbiddenError for a stranger', async () => {
            useCookies({ 'tabletop_admin_my-slug': 'nope' });
            await expect(requireEventOwner('my-slug')).rejects.toBeInstanceOf(ForbiddenError);
        });
    });
});
