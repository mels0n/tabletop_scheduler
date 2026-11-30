import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { cookies, headers } from 'next/headers';
import type { PrismaClient } from '@prisma/client';
import { createSqliteTestDb, generatedClientIsSqlite, type SqliteTestDb } from './sqlite-db';

// Co-managers end to end on SQLite: the real auth module, the real actions and the real
// magic-link route, with a real database. Only the request cookies and headers are stubbed.
const holder = vi.hoisted(() => ({ prisma: null as unknown as PrismaClient }));
vi.mock('@/shared/lib/prisma', () => ({
    get default() {
        return holder.prisma;
    },
}));

vi.mock('@/features/telegram/lib/telegram-client', () => ({
    sendTelegramMessage: vi.fn(async () => 1),
    sendTelegramMessageResult: vi.fn(async () => ({ ok: true, value: 1 })),
    pinChatMessage: vi.fn(),
    getBotUsername: vi.fn(async () => 'TestBot'),
}));

import { GET as magicLink } from '@/app/api/event/[slug]/auth/route';
import { resolveEventAccess, requireEventOwner } from '@/features/auth';
import {
    addCoManager,
    promoteParticipantToCoManager,
    reissueCoManagerLink,
    removeCoManager,
    startCoManagerTelegramLink,
    unlinkCoManagerPlatform,
} from '@/features/event-management/server/co-managers';
import { recoverManagerLink } from '@/features/event-management/server/recovery';
import { linkCoManagerDiscord } from '@/features/event-management/server/co-manager-links';
import { handleTelegramUpdate, resetProcessedUpdatesForTests } from '@/features/telegram/server/update-handler';
import { sendTelegramMessage, sendTelegramMessageResult } from '@/features/telegram/lib/telegram-client';
import { managerRecipients } from '@/features/notifications';
import { resetServerConfigForTests } from '@/shared/config/server';
import { generateManagerMagicLink } from '@/features/event-management/server/recovery-tokens';
import { MAX_CO_MANAGERS } from '@/features/event-management';
import { hashToken, newToken } from '@/shared/lib/token';
import { signIdentity } from '@/shared/lib/session';

const ORIGIN = 'http://selfhost.lan:3000';

function setRequestContext(adminToken?: Record<string, string>) {
    const store = {
        get: vi.fn((name: string) => (adminToken?.[name] !== undefined ? { name, value: adminToken[name] } : undefined)),
        set: vi.fn(),
        delete: vi.fn(),
        getAll: vi.fn(() => []),
        has: vi.fn(),
    };
    vi.mocked(cookies).mockResolvedValue(store as never);
    vi.mocked(headers).mockResolvedValue({ get: () => null } as never);
    return store;
}

const tokenOf = (link: string) => new URL(link).searchParams.get('token')!;
/** The raw token inside a `t.me/<bot>?start=cml_<token>` deep link. */
const startTokenOf = (link: string) => link.split('start=cml_')[1];

describe.skipIf(!generatedClientIsSqlite())('co-managers (SQLite integration)', () => {
    let db: SqliteTestDb;
    let ownerToken: string;
    let otherToken: string;

    beforeAll(async () => {
        db = await createSqliteTestDb();
        holder.prisma = db.prisma;
    }, 60_000);

    afterAll(async () => {
        await db?.cleanup();
    });

    beforeEach(async () => {
        await db.prisma.eventCoManager.deleteMany();
        await db.prisma.event.deleteMany();
        ownerToken = newToken();
        otherToken = newToken();
        await db.prisma.event.create({ data: { slug: 'evt', title: 'Game night', adminToken: hashToken(ownerToken) } });
        await db.prisma.event.create({ data: { slug: 'other', title: 'Other', adminToken: hashToken(otherToken) } });
        setRequestContext({ tabletop_admin_evt: ownerToken });
    });

    it('add, log in through the link, then revoke', async () => {
        const added = await addCoManager('evt', 'Sam');
        if (!added.success) throw new Error(added.error);
        const coToken = tokenOf(added.link);

        // The stored row holds only the hash.
        const stored = await db.prisma.eventCoManager.findMany();
        expect(stored).toHaveLength(1);
        expect(stored[0].tokenHash).toBe(hashToken(coToken));
        expect(JSON.stringify(stored)).not.toContain(coToken);

        // Opening the link sets the admin cookie, redirects to manage and stamps lastUsedAt.
        const store = setRequestContext();
        const res = await magicLink(new NextRequest(`${ORIGIN}/api/event/evt/auth?token=${coToken}`), {
            params: Promise.resolve({ slug: 'evt' }),
        });
        expect(res.headers.get('location')).toBe(`${ORIGIN}/e/evt/manage`);
        expect(store.set.mock.calls[0][0]).toBe('tabletop_admin_evt');
        expect((await db.prisma.eventCoManager.findFirstOrThrow()).lastUsedAt).not.toBeNull();

        // With that cookie the viewer is a co-manager on this event, nothing on the other one.
        setRequestContext({ tabletop_admin_evt: coToken, tabletop_admin_other: coToken });
        expect(await resolveEventAccess('evt')).toEqual({ role: 'co-manager', coManagerId: stored[0].id });
        expect(await resolveEventAccess('other')).toBe(false);
        await expect(requireEventOwner('evt')).rejects.toMatchObject({ code: 'forbidden' });
        await expect(generateManagerMagicLink('evt')).rejects.toMatchObject({ code: 'forbidden' });
        expect(hashToken(ownerToken)).toBe((await db.prisma.event.findUniqueOrThrow({ where: { slug: 'evt' } })).adminToken);

        // Removing them (as the owner) revokes the link at once.
        setRequestContext({ tabletop_admin_evt: ownerToken });
        expect(await removeCoManager('evt', stored[0].id)).toEqual({ success: true, removedSelf: false, removedCount: 1 });
        setRequestContext({ tabletop_admin_evt: coToken });
        expect(await resolveEventAccess('evt')).toBe(false);
    });

    it('reissue invalidates the old link and the new one works', async () => {
        const added = await addCoManager('evt', 'Sam');
        if (!added.success) throw new Error(added.error);
        const reissued = await reissueCoManagerLink('evt', added.coManager.id);
        if (!reissued.success) throw new Error(reissued.error);

        setRequestContext({ tabletop_admin_evt: tokenOf(added.link) });
        expect(await resolveEventAccess('evt')).toBe(false);
        setRequestContext({ tabletop_admin_evt: tokenOf(reissued.link) });
        expect(await resolveEventAccess('evt')).toEqual({ role: 'co-manager', coManagerId: added.coManager.id });
    });

    it('enforces the cap and scopes ids to the event', async () => {
        for (let i = 0; i < MAX_CO_MANAGERS; i++) {
            expect(await addCoManager('evt', `Co ${i}`)).toMatchObject({ success: true });
        }
        expect(await addCoManager('evt', 'One too many')).toMatchObject({ code: 'conflict' });
        expect(await db.prisma.eventCoManager.count()).toBe(MAX_CO_MANAGERS);

        // The other event's owner cannot touch this event's co-managers by id.
        const victim = await db.prisma.eventCoManager.findFirstOrThrow();
        setRequestContext({ tabletop_admin_other: otherToken });
        expect(await removeCoManager('other', victim.id)).toMatchObject({ code: 'not_found' });
        expect(await reissueCoManagerLink('other', victim.id)).toMatchObject({ code: 'not_found' });
        expect(await db.prisma.eventCoManager.count()).toBe(MAX_CO_MANAGERS);
    });

    it('a co-manager can remove themselves and the cookie is cleared', async () => {
        const added = await addCoManager('evt', 'Sam');
        if (!added.success) throw new Error(added.error);
        const store = setRequestContext({ tabletop_admin_evt: tokenOf(added.link) });

        expect(await removeCoManager('evt', added.coManager.id)).toEqual({ success: true, removedSelf: true, removedCount: 1 });
        expect(store.delete).toHaveBeenCalledWith('tabletop_admin_evt');
        expect(await db.prisma.eventCoManager.count()).toBe(0);
    });

    describe('linking, recovery and notifications', () => {
        let coToken: string;
        let coId: string;
        let updateId = 1000;

        const botStart = (token: string, chatId = 4242, username = 'Sam_GM') =>
            handleTelegramUpdate({
                update_id: updateId++,
                message: { text: `/start cml_${token}`, chat: { id: chatId, type: 'private' }, from: { id: chatId, username } },
            });

        beforeEach(async () => {
            vi.stubEnv('TELEGRAM_BOT_TOKEN', 'bot-token');
            resetServerConfigForTests();
            resetProcessedUpdatesForTests();
            vi.mocked(sendTelegramMessage).mockClear();
            vi.mocked(sendTelegramMessageResult).mockClear();
            await db.prisma.loginToken.deleteMany();
            const added = await addCoManager('evt', 'Sam');
            if (!added.success) throw new Error(added.error);
            coToken = tokenOf(added.link);
            coId = added.coManager.id;
        });

        afterAll(() => {
            vi.unstubAllEnvs();
            resetServerConfigForTests();
        });

        it('links Telegram through the bot with a single-use token, touching only the own row', async () => {
            setRequestContext({ tabletop_admin_evt: coToken });
            const started = await startCoManagerTelegramLink('evt');
            if (!started.success) throw new Error(started.error);
            expect((await db.prisma.eventCoManager.findUniqueOrThrow({ where: { id: coId } })).linkToken).toBe(hashToken(startTokenOf(started.link)));

            await botStart(startTokenOf(started.link));

            const linked = await db.prisma.eventCoManager.findUniqueOrThrow({ where: { id: coId } });
            expect(linked).toMatchObject({ chatId: '4242', telegramHandle: 'sam_gm', linkToken: null, linkTokenExpires: null });
            const owner = await db.prisma.event.findUniqueOrThrow({ where: { slug: 'evt' } });
            expect(owner).toMatchObject({ managerChatId: null, managerTelegram: null, recoveryToken: null });
            expect(owner.adminToken).toBe(hashToken(ownerToken));

            // Reuse: the token is gone, nothing changes, the bot says so.
            vi.mocked(sendTelegramMessage).mockClear();
            await botStart(startTokenOf(started.link), 9999, 'mallory');
            expect((await db.prisma.eventCoManager.findUniqueOrThrow({ where: { id: coId } })).chatId).toBe('4242');
            expect(vi.mocked(sendTelegramMessage).mock.calls[0][1]).toContain('Invalid Link');
        });

        it('refuses an expired token', async () => {
            setRequestContext({ tabletop_admin_evt: coToken });
            const started = await startCoManagerTelegramLink('evt');
            if (!started.success) throw new Error(started.error);
            await db.prisma.eventCoManager.update({ where: { id: coId }, data: { linkTokenExpires: new Date(Date.now() - 1000) } });

            await botStart(startTokenOf(started.link));

            expect((await db.prisma.eventCoManager.findUniqueOrThrow({ where: { id: coId } })).chatId).toBeNull();
        });

        it('recovers a lost link by linked handle with a login link, rotating nothing', async () => {
            await db.prisma.eventCoManager.update({ where: { id: coId }, data: { chatId: '4242', telegramHandle: 'sam_gm' } });
            const ownerBefore = (await db.prisma.event.findUniqueOrThrow({ where: { slug: 'evt' } })).adminToken;
            setRequestContext(); // lost the browser: no cookie at all

            expect(await recoverManagerLink('evt', '@Sam_GM', 'telegram')).toMatchObject({ success: true });

            const dm = vi.mocked(sendTelegramMessageResult).mock.calls[0];
            expect(dm[0]).toBe('4242');
            expect(dm[1]).toContain('/auth/login?token=');
            expect(dm[1]).not.toContain('/api/event/evt/auth');
            expect((await db.prisma.event.findUniqueOrThrow({ where: { slug: 'evt' } })).adminToken).toBe(ownerBefore);
            expect((await db.prisma.eventCoManager.findUniqueOrThrow({ where: { id: coId } })).tokenHash).toBe(hashToken(coToken));

            // The existing link still works, and so does the owner's.
            setRequestContext({ tabletop_admin_evt: coToken });
            expect(await resolveEventAccess('evt')).toEqual({ role: 'co-manager', coManagerId: coId });
            setRequestContext({ tabletop_admin_evt: ownerToken });
            expect(await resolveEventAccess('evt')).toEqual({ role: 'owner' });

            // A second request inside the cooldown is refused and changes nothing.
            setRequestContext();
            expect(await recoverManagerLink('evt', 'sam_gm', 'telegram')).toMatchObject({ error: expect.stringMatching(/wait a minute/i) });
            setRequestContext({ tabletop_admin_evt: coToken });
            expect(await resolveEventAccess('evt')).toEqual({ role: 'co-manager', coManagerId: coId });
        });

        it('reissue disconnects linked identities and pending link tokens', async () => {
            // Link through the bot so a real cml_ token is redeemed, then start a second pending one.
            setRequestContext({ tabletop_admin_evt: coToken });
            const first = await startCoManagerTelegramLink('evt');
            if (!first.success) throw new Error(first.error);
            await botStart(startTokenOf(first.link));
            expect((await db.prisma.eventCoManager.findUniqueOrThrow({ where: { id: coId } })).chatId).toBe('4242');
            const pending = await startCoManagerTelegramLink('evt');
            if (!pending.success) throw new Error(pending.error);
            await db.prisma.eventCoManager.update({
                where: { id: coId },
                data: { discordId: '555555555555555555', discordUsername: 'Sam' },
            });

            // The linked chat identity grants access before the reissue.
            const identityCookie = { tabletop_user_chat_id: signIdentity('telegram', '4242') };
            setRequestContext(identityCookie);
            expect(await resolveEventAccess('evt')).toEqual({ role: 'co-manager', coManagerId: coId });

            setRequestContext({ tabletop_admin_evt: ownerToken });
            const reissued = await reissueCoManagerLink('evt', coId);
            if (!reissued.success) throw new Error(reissued.error);

            expect(await db.prisma.eventCoManager.findUniqueOrThrow({ where: { id: coId } })).toMatchObject({
                chatId: null,
                telegramHandle: null,
                discordId: null,
                discordUsername: null,
                linkToken: null,
                linkTokenExpires: null,
            });

            // The old identity cookie no longer grants access.
            setRequestContext(identityCookie);
            expect(await resolveEventAccess('evt')).toBe(false);

            // The pending token can no longer be redeemed, and links nothing.
            await botStart(startTokenOf(pending.link), 9999, 'mallory');
            expect((await db.prisma.eventCoManager.findUniqueOrThrow({ where: { id: coId } })).chatId).toBeNull();

            // The old link is dead, the new one works.
            setRequestContext({ tabletop_admin_evt: coToken });
            expect(await resolveEventAccess('evt')).toBe(false);
            setRequestContext({ tabletop_admin_evt: tokenOf(reissued.link) });
            expect(await resolveEventAccess('evt')).toEqual({ role: 'co-manager', coManagerId: coId });
        });

        it('resolves one identity independently per event: owner of one, co-manager of the other', async () => {
            await db.prisma.eventCoManager.update({ where: { id: coId }, data: { chatId: '4242', telegramHandle: 'sam_gm' } });
            await db.prisma.event.update({ where: { slug: 'other' }, data: { managerChatId: '4242', managerTelegram: 'sam_gm' } });
            setRequestContext();

            // On the event they own, the owner path runs (a login link); the co-manager row of the other event is untouched.
            expect(await recoverManagerLink('other', 'sam_gm', 'telegram')).toMatchObject({ success: true });
            expect((await db.prisma.eventCoManager.findUniqueOrThrow({ where: { id: coId } })).tokenHash).toBe(hashToken(coToken));
            expect(vi.mocked(sendTelegramMessageResult).mock.calls[0][1]).toContain('/auth/login?token=');
        });

        it('links Discord only for a signed-in co-manager and never writes the owner slot', async () => {
            const user = { id: '555555555555555555', username: 'Sam' };

            setRequestContext({ tabletop_admin_evt: ownerToken });
            expect(await linkCoManagerDiscord('evt', user)).toBe(false);
            setRequestContext();
            expect(await linkCoManagerDiscord('evt', user)).toBe(false);

            setRequestContext({ tabletop_admin_evt: coToken });
            expect(await linkCoManagerDiscord('evt', user)).toBe(true);
            expect(await db.prisma.eventCoManager.findUniqueOrThrow({ where: { id: coId } })).toMatchObject({
                discordId: user.id,
                discordUsername: 'Sam',
            });
            expect(await db.prisma.event.findUniqueOrThrow({ where: { slug: 'evt' } })).toMatchObject({
                managerDiscordId: null,
                managerDiscordUsername: null,
            });
        });

        it('lets a co-manager unlink only themselves, and the owner cannot', async () => {
            await db.prisma.eventCoManager.update({
                where: { id: coId },
                data: { chatId: '4242', telegramHandle: 'sam_gm', discordId: '555555555555555555', discordUsername: 'Sam' },
            });

            setRequestContext({ tabletop_admin_evt: ownerToken });
            expect(await unlinkCoManagerPlatform('evt', 'telegram')).toMatchObject({ code: 'forbidden' });

            setRequestContext({ tabletop_admin_evt: coToken });
            expect(await unlinkCoManagerPlatform('evt', 'telegram')).toEqual({ success: true });
            expect(await db.prisma.eventCoManager.findUniqueOrThrow({ where: { id: coId } })).toMatchObject({
                chatId: null,
                telegramHandle: null,
                discordId: '555555555555555555',
            });
        });

        it('fans manager DMs out to linked co-managers, once per distinct account', async () => {
            await db.prisma.event.update({ where: { slug: 'evt' }, data: { managerChatId: '1' } });
            await db.prisma.eventCoManager.update({ where: { id: coId }, data: { chatId: '1', discordId: 'd-sam' } });
            await addCoManager('evt', 'Kim');

            const event = await db.prisma.event.findUniqueOrThrow({
                where: { slug: 'evt' },
                select: { managerChatId: true, managerDiscordId: true, coManagers: { select: { chatId: true, discordId: true } } },
            });

            expect(managerRecipients(event)).toEqual([
                { telegramChatId: '1', discordUserId: null },
                { telegramChatId: null, discordUserId: 'd-sam' },
            ]);
        });
    });

    describe('tracking and revocation', () => {
        /** Adds a co-manager as the holder of `asToken` (the owner token when omitted). Returns id and raw token. */
        async function addAs(name: string, asToken: string = ownerToken) {
            setRequestContext({ tabletop_admin_evt: asToken });
            const res = await addCoManager('evt', name);
            if (!res.success) throw new Error(res.error);
            return { id: res.coManager.id, token: tokenOf(res.link) };
        }
        const exists = async (id: string) => (await db.prisma.eventCoManager.findUnique({ where: { id } })) !== null;

        it('records who added each co-manager', async () => {
            const a = await addAs('Ann');
            const b = await addAs('Bo', a.token);
            const rows = await db.prisma.eventCoManager.findMany({ select: { id: true, addedById: true } });
            expect(rows.find((r) => r.id === a.id)!.addedById).toBeNull();
            expect(rows.find((r) => r.id === b.id)!.addedById).toBe(a.id);
        });

        it('removing a co-manager removes everyone they added, recursively, and nobody else', async () => {
            const a = await addAs('Ann');
            const b = await addAs('Bo', a.token);
            const c = await addAs('Cy', b.token);
            const d = await addAs('Di');

            setRequestContext({ tabletop_admin_evt: ownerToken });
            expect(await removeCoManager('evt', a.id)).toEqual({ success: true, removedSelf: false, removedCount: 3 });

            expect(await exists(a.id)).toBe(false);
            expect(await exists(b.id)).toBe(false);
            expect(await exists(c.id)).toBe(false);
            expect(await exists(d.id)).toBe(true);

            // Their links stop working at once.
            setRequestContext({ tabletop_admin_evt: c.token });
            expect(await resolveEventAccess('evt')).toBe(false);
            setRequestContext({ tabletop_admin_evt: d.token });
            expect(await resolveEventAccess('evt')).toEqual({ role: 'co-manager', coManagerId: d.id });
        });

        it('a co-manager removing their adder removes themselves and loses the cookie', async () => {
            const a = await addAs('Ann');
            const b = await addAs('Bo', a.token);
            const store = setRequestContext({ tabletop_admin_evt: b.token });

            expect(await removeCoManager('evt', a.id)).toEqual({ success: true, removedSelf: true, removedCount: 2 });
            expect(store.delete).toHaveBeenCalledWith('tabletop_admin_evt');
            expect(await db.prisma.eventCoManager.count()).toBe(0);
        });

        it('the database cascades the self-relation too (foreign keys are enforced on SQLite)', async () => {
            const a = await addAs('Ann');
            const b = await addAs('Bo', a.token);
            await db.prisma.eventCoManager.delete({ where: { id: a.id } });
            expect(await exists(b.id)).toBe(false);
        });

        it('reissue is denied for a sibling, allowed for the owner, the holder and an ancestor', async () => {
            const a = await addAs('Ann');
            const b = await addAs('Bo', a.token);
            const sib = await addAs('Sib');

            setRequestContext({ tabletop_admin_evt: sib.token });
            expect(await reissueCoManagerLink('evt', b.id)).toMatchObject({ code: 'forbidden' });
            expect(await reissueCoManagerLink('evt', a.id)).toMatchObject({ code: 'forbidden' });
            // The target's link is untouched by the refused attempts.
            setRequestContext({ tabletop_admin_evt: b.token });
            expect(await resolveEventAccess('evt')).toEqual({ role: 'co-manager', coManagerId: b.id });

            setRequestContext({ tabletop_admin_evt: a.token });
            expect(await reissueCoManagerLink('evt', b.id)).toMatchObject({ success: true });
            setRequestContext({ tabletop_admin_evt: ownerToken });
            expect(await reissueCoManagerLink('evt', b.id)).toMatchObject({ success: true });
        });

        it('self reissue sets the new token as the admin cookie so the caller keeps access', async () => {
            const a = await addAs('Ann');
            const store = setRequestContext({ tabletop_admin_evt: a.token });
            const res = await reissueCoManagerLink('evt', a.id);
            if (!res.success) throw new Error(res.error);

            expect(res.reissuedSelf).toBe(true);
            expect(store.set).toHaveBeenCalledWith('tabletop_admin_evt', tokenOf(res.link), expect.any(Object));
            setRequestContext({ tabletop_admin_evt: tokenOf(res.link) });
            expect(await resolveEventAccess('evt')).toEqual({ role: 'co-manager', coManagerId: a.id });
        });

        it('a linked identity cookie is refused on another event and after removal', async () => {
            const a = await addAs('Ann');
            await db.prisma.eventCoManager.update({ where: { id: a.id }, data: { chatId: '4242', telegramHandle: 'ann' } });
            const identityCookie = { tabletop_user_chat_id: signIdentity('telegram', '4242') };

            setRequestContext(identityCookie);
            expect(await resolveEventAccess('evt')).toEqual({ role: 'co-manager', coManagerId: a.id });
            expect(await resolveEventAccess('other')).toBe(false);

            setRequestContext({ tabletop_admin_evt: ownerToken });
            await removeCoManager('evt', a.id);
            setRequestContext(identityCookie);
            expect(await resolveEventAccess('evt')).toBe(false);
        });

        it('one account links to at most one co-manager per event (unique index)', async () => {
            const a = await addAs('Ann');
            const b = await addAs('Bo');
            const user = { id: '555555555555555555', username: 'Sam' };

            setRequestContext({ tabletop_admin_evt: a.token });
            expect(await linkCoManagerDiscord('evt', user)).toBe(true);
            setRequestContext({ tabletop_admin_evt: b.token });
            expect(await linkCoManagerDiscord('evt', user)).toBe(false);
            await expect(
                db.prisma.eventCoManager.update({ where: { id: b.id }, data: { discordId: user.id } }),
            ).rejects.toMatchObject({ code: 'P2002' });
        });
    });

    describe('promoting a player', () => {
        const makePlayer = (data: Record<string, unknown> = {}) =>
            db.prisma.event
                .findUniqueOrThrow({ where: { slug: 'evt' } })
                .then((e) => db.prisma.participant.create({ data: { eventId: e.id, name: 'Pat', ...data } }));

        it('copies the verified identity, so the identity cookie grants access', async () => {
            const pat = await makePlayer({ chatId: '4242', telegramId: 'typedhandle', discordId: '777', discordUsername: 'PatLabel' });
            const res = await promoteParticipantToCoManager('evt', pat.id);
            if (!res.success) throw new Error(res.error);
            expect(res.carriedOver).toEqual({ telegram: true, discord: true });
            expect(res.coManager).toMatchObject({ name: 'Pat', participantId: pat.id, participantName: 'Pat' });

            // Typed handle and the client-writable Discord label are never copied.
            const stored = await db.prisma.eventCoManager.findFirstOrThrow();
            expect(stored).toMatchObject({ chatId: '4242', discordId: '777', telegramHandle: null, discordUsername: null, participantId: pat.id });

            setRequestContext({ tabletop_user_chat_id: signIdentity('telegram', '4242') });
            expect(await resolveEventAccess('evt')).toEqual({ role: 'co-manager', coManagerId: stored.id });
            setRequestContext({ tabletop_admin_evt: tokenOf(res.link) });
            expect(await resolveEventAccess('evt')).toEqual({ role: 'co-manager', coManagerId: stored.id });
        });

        it('refuses a second promotion of the same player and a player from another event', async () => {
            const pat = await makePlayer();
            expect(await promoteParticipantToCoManager('evt', pat.id)).toMatchObject({ success: true });
            expect(await promoteParticipantToCoManager('evt', pat.id)).toMatchObject({ code: 'conflict' });

            const other = await db.prisma.event.findUniqueOrThrow({ where: { slug: 'other' } });
            const stranger = await db.prisma.participant.create({ data: { eventId: other.id, name: 'Eve' } });
            expect(await promoteParticipantToCoManager('evt', stranger.id)).toMatchObject({ code: 'not_found' });
        });

        it('skips an identity another co-manager already holds and still creates the row', async () => {
            const sam = await addCoManager('evt', 'Sam');
            if (!sam.success) throw new Error(sam.error);
            await db.prisma.eventCoManager.update({ where: { id: sam.coManager.id }, data: { chatId: '4242' } });
            const pat = await makePlayer({ chatId: '4242', discordId: '777' });

            const res = await promoteParticipantToCoManager('evt', pat.id);
            if (!res.success) throw new Error(res.error);
            expect(res.skipped).toEqual(['telegram']);
            expect(res.carriedOver).toEqual({ telegram: false, discord: true });
        });

        it('removing the player keeps the co-manager; removing the co-manager keeps the player', async () => {
            const pat = await makePlayer({ chatId: '4242' });
            const res = await promoteParticipantToCoManager('evt', pat.id);
            if (!res.success) throw new Error(res.error);

            await db.prisma.participant.delete({ where: { id: pat.id } });
            const kept = await db.prisma.eventCoManager.findFirstOrThrow();
            expect(kept.participantId).toBeNull();
            setRequestContext({ tabletop_admin_evt: tokenOf(res.link) });
            expect(await resolveEventAccess('evt')).toEqual({ role: 'co-manager', coManagerId: kept.id });

            const pat2 = await makePlayer({ name: 'Quinn' });
            const res2 = await promoteParticipantToCoManager('evt', pat2.id);
            if (!res2.success) throw new Error(res2.error);
            setRequestContext({ tabletop_admin_evt: ownerToken });
            await removeCoManager('evt', res2.coManager.id);
            expect(await db.prisma.participant.findUnique({ where: { id: pat2.id } })).not.toBeNull();
        });

        it('records who promoted and enforces the cap', async () => {
            const sam = await addCoManager('evt', 'Sam');
            if (!sam.success) throw new Error(sam.error);
            setRequestContext({ tabletop_admin_evt: tokenOf(sam.link) });
            const pat = await makePlayer();
            const res = await promoteParticipantToCoManager('evt', pat.id);
            if (!res.success) throw new Error(res.error);
            expect((await db.prisma.eventCoManager.findUniqueOrThrow({ where: { id: res.coManager.id } })).addedById).toBe(sam.coManager.id);

            setRequestContext({ tabletop_admin_evt: ownerToken });
            for (let i = 0; i < MAX_CO_MANAGERS - 3; i++) await addCoManager('evt', `Co ${i}`);
            const last = await makePlayer({ name: 'Last' });
            expect(await promoteParticipantToCoManager('evt', last.id)).toMatchObject({ success: true });
            const over = await makePlayer({ name: 'Over' });
            expect(await promoteParticipantToCoManager('evt', over.id)).toMatchObject({ code: 'conflict' });
        });
    });

    it('deleting the event removes its co-managers', async () => {
        await addCoManager('evt', 'Sam');
        await db.prisma.event.delete({ where: { slug: 'evt' } });
        expect(await db.prisma.eventCoManager.count()).toBe(0);
    });
});
