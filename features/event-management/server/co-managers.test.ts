import { describe, it, expect, vi, beforeEach } from 'vitest';
import { cookies } from 'next/headers';
import prisma from '@/shared/lib/prisma';
import { hashToken } from '@/shared/lib/token';
import { resolveEventAccess } from '@/features/auth/server/verify';
import { setAdminCookie } from '@/features/auth/server/actions';
import { MAX_CO_MANAGERS } from '../model/co-managers';
import {
    addCoManager,
    promoteParticipantToCoManager,
    reissueCoManagerLink,
    removeCoManager,
    startCoManagerTelegramLink,
    unlinkCoManagerPlatform,
} from './co-managers';

vi.mock('@/shared/lib/prisma');
vi.mock('@/shared/lib/url', () => ({ getBaseUrl: vi.fn(() => 'https://tt.example') }));
vi.mock('@/features/auth/server/verify', () => ({ resolveEventAccess: vi.fn() }));
vi.mock('@/features/auth/server/actions', () => ({ setAdminCookie: vi.fn() }));
vi.mock('@/features/telegram', () => ({ getBotUsername: vi.fn(async () => 'TestBot') }));

const mockPrisma = prisma as unknown as {
    event: { findUnique: ReturnType<typeof vi.fn> };
    participant: { findFirst: ReturnType<typeof vi.fn> };
    eventCoManager: {
        count: ReturnType<typeof vi.fn>;
        create: ReturnType<typeof vi.fn>;
        findFirst: ReturnType<typeof vi.fn>;
        findMany: ReturnType<typeof vi.fn>;
        updateMany: ReturnType<typeof vi.fn>;
        deleteMany: ReturnType<typeof vi.fn>;
    };
};
const cm = mockPrisma.eventCoManager;
const access = vi.mocked(resolveEventAccess);

const CREATED = new Date('2026-11-01T00:00:00Z');
const row = (over: Record<string, unknown> = {}) => ({
    id: 'cm1', name: 'Sam', chatId: null, discordId: null, createdAt: CREATED, lastUsedAt: null, addedById: null, ...over,
});
/** The id/addedById tree the actions load: cm1 (by owner) -> cm2 -> cm3, cm4 (by owner, unrelated). */
const TREE = [
    { id: 'cm1', addedById: null },
    { id: 'cm2', addedById: 'cm1' },
    { id: 'cm3', addedById: 'cm2' },
    { id: 'cm4', addedById: null },
];

beforeEach(() => {
    vi.resetAllMocks();
    access.mockResolvedValue({ role: 'owner' });
    mockPrisma.event.findUnique.mockResolvedValue({ id: 42 });
    cm.count.mockResolvedValue(0);
    cm.create.mockImplementation(async ({ data }: { data: { name: string } }) => row({ name: data.name }));
    cm.updateMany.mockResolvedValue({ count: 1 });
    cm.deleteMany.mockResolvedValue({ count: 1 });
    cm.findFirst.mockResolvedValue(row());
    cm.findMany.mockResolvedValue(TREE);
});

describe('addCoManager', () => {
    it('creates a co-manager, stores only the hash, and returns the raw link once', async () => {
        const res = await addCoManager('evt', '  Sam  ');

        expect(res).toMatchObject({ success: true, coManager: { id: 'cm1', name: 'Sam', hasTelegram: false, hasDiscord: false } });
        if (!res.success) throw new Error('expected success');
        const token = new URL(res.link).searchParams.get('token')!;
        expect(res.link).toBe(`https://tt.example/api/event/evt/auth?token=${token}`);
        expect(token).toMatch(/^[0-9A-Za-z]{22}$/);

        const data = cm.create.mock.calls[0][0].data;
        expect(data).toMatchObject({ eventId: 42, name: 'Sam', tokenHash: hashToken(token) });
        expect(data.id).toMatch(/^[0-9A-Za-z]{22}$/);
        expect(JSON.stringify(res.coManager)).not.toContain(hashToken(token));
        expect(JSON.stringify(cm.create.mock.calls)).not.toContain(token);
    });

    it('records the owner as adder with a null addedById', async () => {
        await addCoManager('evt', 'Sam');
        expect(cm.create.mock.calls[0][0].data.addedById).toBeNull();
    });

    it('lets a co-manager add another and records who added them', async () => {
        access.mockResolvedValue({ role: 'co-manager', coManagerId: 'cm9' });
        expect(await addCoManager('evt', 'Kim')).toMatchObject({ success: true });
        expect(cm.create.mock.calls[0][0].data.addedById).toBe('cm9');
    });

    it('rejects a caller who is not a manager', async () => {
        access.mockResolvedValue(false);
        expect(await addCoManager('evt', 'Sam')).toMatchObject({ error: 'Forbidden', code: 'forbidden' });
        expect(cm.create).not.toHaveBeenCalled();
    });

    it.each([['empty', ''], ['blank', '   '], ['too long', 'x'.repeat(41)], ['not a string', 5 as unknown as string]])(
        'rejects an invalid name (%s) before any lookup',
        async (_label, name) => {
            expect(await addCoManager('evt', name)).toMatchObject({ code: 'validation' });
            expect(access).not.toHaveBeenCalled();
            expect(cm.create).not.toHaveBeenCalled();
        },
    );

    it('rejects a malformed slug', async () => {
        expect(await addCoManager('bad slug!', 'Sam')).toMatchObject({ code: 'validation' });
        expect(access).not.toHaveBeenCalled();
    });

    it('accepts a 40 character name', async () => {
        expect(await addCoManager('evt', 'x'.repeat(40))).toMatchObject({ success: true });
    });

    it('refuses to add past the cap', async () => {
        cm.count.mockResolvedValue(MAX_CO_MANAGERS);
        expect(await addCoManager('evt', 'Sam')).toMatchObject({ code: 'conflict' });
        expect(cm.create).not.toHaveBeenCalled();
    });

    it('allows the last slot', async () => {
        cm.count.mockResolvedValue(MAX_CO_MANAGERS - 1);
        expect(await addCoManager('evt', 'Sam')).toMatchObject({ success: true });
    });

    it('rolls its own row back when a concurrent add pushed the count over the cap', async () => {
        cm.count.mockResolvedValueOnce(MAX_CO_MANAGERS - 1).mockResolvedValueOnce(MAX_CO_MANAGERS + 1);
        expect(await addCoManager('evt', 'Sam')).toMatchObject({ code: 'conflict' });
        expect(cm.deleteMany).toHaveBeenCalledWith({ where: { id: 'cm1' } });
    });

    it('reports a missing event', async () => {
        mockPrisma.event.findUnique.mockResolvedValue(null);
        expect(await addCoManager('evt', 'Sam')).toMatchObject({ code: 'not_found' });
    });

    it('turns an unexpected failure into a generic message', async () => {
        cm.create.mockRejectedValue(new Error('secret db detail'));
        const res = await addCoManager('evt', 'Sam');
        expect(res).toEqual({ error: 'Could not add the co-manager. Please try again.' });
    });
});

describe('reissueCoManagerLink', () => {
    it('rotates the hash for a co-manager of this event and returns the new link', async () => {
        const res = await reissueCoManagerLink('evt', 'cm1');
        if (!res.success) throw new Error('expected success');
        const token = new URL(res.link).searchParams.get('token')!;
        expect(cm.updateMany).toHaveBeenCalledWith({
            where: { id: 'cm1', eventId: 42 },
            data: {
                tokenHash: hashToken(token),
                chatId: null,
                telegramHandle: null,
                discordId: null,
                discordUsername: null,
                linkToken: null,
                linkTokenExpires: null,
            },
        });
    });

    it('rejects an id that belongs to another event', async () => {
        expect(await reissueCoManagerLink('evt', 'otherEventCm')).toMatchObject({ code: 'not_found' });
        expect(cm.updateMany).not.toHaveBeenCalled();
    });

    it('rejects a caller who is not a manager and a malformed id', async () => {
        access.mockResolvedValue(false);
        expect(await reissueCoManagerLink('evt', 'cm1')).toMatchObject({ code: 'forbidden' });
        expect(cm.updateMany).not.toHaveBeenCalled();
        expect(await reissueCoManagerLink('evt', '../x')).toMatchObject({ code: 'validation' });
    });

    it('denies a sibling co-manager and a person the target added over', async () => {
        access.mockResolvedValue({ role: 'co-manager', coManagerId: 'cm4' });
        expect(await reissueCoManagerLink('evt', 'cm2')).toMatchObject({ code: 'forbidden' });
        access.mockResolvedValue({ role: 'co-manager', coManagerId: 'cm2' });
        expect(await reissueCoManagerLink('evt', 'cm1')).toMatchObject({ code: 'forbidden' });
        expect(cm.updateMany).not.toHaveBeenCalled();
    });

    it('allows the owner, the holder, a direct adder and a transitive ancestor', async () => {
        access.mockResolvedValue({ role: 'owner' });
        expect(await reissueCoManagerLink('evt', 'cm3')).toMatchObject({ success: true });
        access.mockResolvedValue({ role: 'co-manager', coManagerId: 'cm3' });
        expect(await reissueCoManagerLink('evt', 'cm3')).toMatchObject({ success: true });
        access.mockResolvedValue({ role: 'co-manager', coManagerId: 'cm2' });
        expect(await reissueCoManagerLink('evt', 'cm3')).toMatchObject({ success: true });
        access.mockResolvedValue({ role: 'co-manager', coManagerId: 'cm1' });
        expect(await reissueCoManagerLink('evt', 'cm3')).toMatchObject({ success: true });
    });

    it('sets the new token as the admin cookie when the caller reissues their own row', async () => {
        access.mockResolvedValue({ role: 'co-manager', coManagerId: 'cm2' });
        const res = await reissueCoManagerLink('evt', 'cm2');
        if (!res.success) throw new Error('expected success');
        const token = new URL(res.link).searchParams.get('token')!;
        expect(res.reissuedSelf).toBe(true);
        expect(setAdminCookie).toHaveBeenCalledWith('evt', token);
    });

    it('leaves the caller cookie alone when someone else is reissued', async () => {
        access.mockResolvedValue({ role: 'co-manager', coManagerId: 'cm1' });
        const res = await reissueCoManagerLink('evt', 'cm2');
        expect(res).toMatchObject({ success: true, reissuedSelf: false });
        expect(setAdminCookie).not.toHaveBeenCalled();
    });
});

describe('removeCoManager', () => {
    const cookieStore = { delete: vi.fn() };
    beforeEach(() => {
        (cookies as unknown as ReturnType<typeof vi.fn>).mockResolvedValue(cookieStore);
    });

    it('lets the owner remove a co-manager, scoped to the event, and keeps cookies alone', async () => {
        expect(await removeCoManager('evt', 'cm4')).toEqual({ success: true, removedSelf: false, removedCount: 1 });
        expect(cm.deleteMany).toHaveBeenCalledWith({ where: { id: { in: ['cm4'] }, eventId: 42 } });
        expect(cookieStore.delete).not.toHaveBeenCalled();
    });

    it('removes everyone the target added, directly or through others', async () => {
        cm.deleteMany.mockResolvedValue({ count: 3 });
        expect(await removeCoManager('evt', 'cm1')).toEqual({ success: true, removedSelf: false, removedCount: 3 });
        const ids = cm.deleteMany.mock.calls[0][0].where.id.in as string[];
        expect([...ids].sort()).toEqual(['cm1', 'cm2', 'cm3']);
        expect(ids).not.toContain('cm4');
    });

    it('lets a co-manager remove another co-manager', async () => {
        access.mockResolvedValue({ role: 'co-manager', coManagerId: 'cm9' });
        expect(await removeCoManager('evt', 'cm4')).toMatchObject({ success: true, removedSelf: false });
        expect(cookieStore.delete).not.toHaveBeenCalled();
    });

    it('lets a co-manager remove themselves and clears their admin cookie', async () => {
        access.mockResolvedValue({ role: 'co-manager', coManagerId: 'cm4' });
        expect(await removeCoManager('evt', 'cm4')).toMatchObject({ success: true, removedSelf: true });
        expect(cookieStore.delete).toHaveBeenCalledWith('tabletop_admin_evt');
    });

    it('clears the cookie of a caller who is removed as a descendant of the target', async () => {
        access.mockResolvedValue({ role: 'co-manager', coManagerId: 'cm3' });
        cm.deleteMany.mockResolvedValue({ count: 3 });
        expect(await removeCoManager('evt', 'cm1')).toMatchObject({ success: true, removedSelf: true });
        expect(cookieStore.delete).toHaveBeenCalledWith('tabletop_admin_evt');
    });

    it('rejects an id from another event (nothing deleted for it)', async () => {
        expect(await removeCoManager('evt', 'otherEventCm')).toMatchObject({ code: 'not_found' });
        expect(cm.deleteMany).not.toHaveBeenCalled();
        expect(cookieStore.delete).not.toHaveBeenCalled();
    });

    it('cannot remove the owner: the owner has no co-manager row, so no id matches', async () => {
        expect(await removeCoManager('evt', 'owner')).toMatchObject({ code: 'not_found' });
        expect(cm.deleteMany).not.toHaveBeenCalled();
    });

    it('rejects a caller who is not a manager', async () => {
        access.mockResolvedValue(false);
        expect(await removeCoManager('evt', 'cm1')).toMatchObject({ code: 'forbidden' });
        expect(cm.deleteMany).not.toHaveBeenCalled();
    });
});

describe('startCoManagerTelegramLink', () => {
    beforeEach(() => {
        access.mockResolvedValue({ role: 'co-manager', coManagerId: 'cm1' });
    });

    it('mints a 15 minute token on the own row of the caller and returns the full bot deep link once', async () => {
        const before = Date.now();
        const res = await startCoManagerTelegramLink('evt');

        if (!res.success) throw new Error('expected success');
        const token = res.link.replace('https://t.me/TestBot?start=cml_', '');
        expect(res.link.startsWith('https://t.me/TestBot?start=cml_')).toBe(true);
        expect(token).toMatch(/^[0-9A-Za-z]{22}$/);
        const call = cm.updateMany.mock.calls[0][0];
        expect(call.where).toEqual({ id: 'cm1', event: { slug: 'evt' } });
        expect(call.data.linkToken).toBe(hashToken(token));
        const ttl = call.data.linkTokenExpires.getTime() - before;
        expect(ttl).toBeGreaterThan(14 * 60 * 1000);
        expect(ttl).toBeLessThanOrEqual(15 * 60 * 1000 + 1000);
        expect(JSON.stringify(cm.updateMany.mock.calls)).not.toContain(token);
    });

    it('never writes the event, so the owner Telegram fields stay untouched', async () => {
        await startCoManagerTelegramLink('evt');

        expect(mockPrisma.event.findUnique).not.toHaveBeenCalled();
    });

    it('refuses the owner (who uses the owner registration) and a non-manager', async () => {
        access.mockResolvedValue({ role: 'owner' });
        expect(await startCoManagerTelegramLink('evt')).toMatchObject({ code: 'forbidden' });

        access.mockResolvedValue(false);
        expect(await startCoManagerTelegramLink('evt')).toMatchObject({ code: 'forbidden' });
        expect(cm.updateMany).not.toHaveBeenCalled();
    });

    it('rejects a malformed slug and reports a vanished row', async () => {
        expect(await startCoManagerTelegramLink('bad slug!')).toMatchObject({ code: 'validation' });

        cm.updateMany.mockResolvedValue({ count: 0 });
        expect(await startCoManagerTelegramLink('evt')).toMatchObject({ code: 'not_found' });
    });
});

describe('unlinkCoManagerPlatform', () => {
    beforeEach(() => {
        access.mockResolvedValue({ role: 'co-manager', coManagerId: 'cm1' });
    });

    it('clears Telegram from the own row only, with any pending link token', async () => {
        expect(await unlinkCoManagerPlatform('evt', 'telegram')).toEqual({ success: true });

        expect(cm.updateMany).toHaveBeenCalledWith({
            where: { id: 'cm1', eventId: 42 },
            data: { chatId: null, telegramHandle: null, linkToken: null, linkTokenExpires: null },
        });
    });

    it('clears Discord from the own row only', async () => {
        expect(await unlinkCoManagerPlatform('evt', 'discord')).toEqual({ success: true });

        expect(cm.updateMany).toHaveBeenCalledWith({
            where: { id: 'cm1', eventId: 42 },
            data: { discordId: null, discordUsername: null },
        });
    });

    it('refuses the owner, a non-manager and an unknown platform', async () => {
        access.mockResolvedValue({ role: 'owner' });
        expect(await unlinkCoManagerPlatform('evt', 'telegram')).toMatchObject({ code: 'forbidden' });

        access.mockResolvedValue(false);
        expect(await unlinkCoManagerPlatform('evt', 'telegram')).toMatchObject({ code: 'forbidden' });

        access.mockResolvedValue({ role: 'co-manager', coManagerId: 'cm1' });
        expect(await unlinkCoManagerPlatform('evt', 'email')).toMatchObject({ code: 'validation' });
        expect(cm.updateMany).not.toHaveBeenCalled();
    });
});

describe('promoteParticipantToCoManager', () => {
    const player = (over: Record<string, unknown> = {}) => ({ id: 7, name: '  Pat  ', ...over });

    beforeEach(() => {
        mockPrisma.participant.findFirst.mockResolvedValue(player());
        // No existing link for this player.
        cm.findFirst.mockResolvedValue(null);
    });

    it('creates a co-manager named after the player, linked to the participant, and returns the link once', async () => {
        const res = await promoteParticipantToCoManager('evt', 7);
        if (!res.success) throw new Error('expected success');
        const token = new URL(res.link).searchParams.get('token')!;
        expect(cm.create.mock.calls[0][0].data).toMatchObject({
            eventId: 42, name: 'Pat', participantId: 7, tokenHash: hashToken(token), addedById: null,
        });
        expect(JSON.stringify(cm.create.mock.calls)).not.toContain(token);
    });

    it('looks the player up scoped to this event', async () => {
        await promoteParticipantToCoManager('evt', 7);
        expect(mockPrisma.participant.findFirst).toHaveBeenCalledWith(expect.objectContaining({ where: { id: 7, eventId: 42 } }));
    });

    it('rejects a player who is not on this event', async () => {
        mockPrisma.participant.findFirst.mockResolvedValue(null);
        expect(await promoteParticipantToCoManager('evt', 7)).toMatchObject({ code: 'not_found' });
        expect(cm.create).not.toHaveBeenCalled();
    });

    it('rejects a player who is already a co-manager', async () => {
        cm.findFirst.mockResolvedValue({ id: 'cm1' });
        expect(await promoteParticipantToCoManager('evt', 7)).toMatchObject({ code: 'conflict' });
        expect(cm.create).not.toHaveBeenCalled();
    });

    it('enforces the cap', async () => {
        cm.count.mockResolvedValue(MAX_CO_MANAGERS);
        expect(await promoteParticipantToCoManager('evt', 7)).toMatchObject({ code: 'conflict' });
        expect(cm.create).not.toHaveBeenCalled();
    });

    it('rolls back when a concurrent add pushed the count over the cap', async () => {
        cm.count.mockResolvedValueOnce(MAX_CO_MANAGERS - 1).mockResolvedValueOnce(MAX_CO_MANAGERS + 1);
        expect(await promoteParticipantToCoManager('evt', 7)).toMatchObject({ code: 'conflict' });
        expect(cm.deleteMany).toHaveBeenCalledWith({ where: { id: 'cm1' } });
    });

    it('tracks who promoted: the owner as null, a co-manager by id', async () => {
        await promoteParticipantToCoManager('evt', 7);
        expect(cm.create.mock.calls[0][0].data.addedById).toBeNull();
        access.mockResolvedValue({ role: 'co-manager', coManagerId: 'cm9' });
        await promoteParticipantToCoManager('evt', 7);
        expect(cm.create.mock.calls[1][0].data.addedById).toBe('cm9');
    });

    it('rejects a non-manager and invalid input before any lookup', async () => {
        access.mockResolvedValue(false);
        expect(await promoteParticipantToCoManager('evt', 7)).toMatchObject({ code: 'forbidden' });
        expect(await promoteParticipantToCoManager('bad slug!', 7)).toMatchObject({ code: 'validation' });
        expect(await promoteParticipantToCoManager('evt', -1)).toMatchObject({ code: 'validation' });
        expect(await promoteParticipantToCoManager('evt', 1.5)).toMatchObject({ code: 'validation' });
        expect(mockPrisma.participant.findFirst).not.toHaveBeenCalled();
        expect(cm.create).not.toHaveBeenCalled();
    });

    it('trims the player name to the co-manager name maximum', async () => {
        mockPrisma.participant.findFirst.mockResolvedValue(player({ name: 'x'.repeat(60) }));
        await promoteParticipantToCoManager('evt', 7);
        expect(cm.create.mock.calls[0][0].data.name).toBe('x'.repeat(40));
    });

    it('records the player only: never selects or copies chatId, discordId, handles or labels', async () => {
        await promoteParticipantToCoManager('evt', 7);
        expect(mockPrisma.participant.findFirst.mock.calls[0][0].select).toEqual({ id: true, name: true });
        const data = cm.create.mock.calls[0][0].data;
        for (const key of ['chatId', 'discordId', 'telegramHandle', 'discordUsername']) expect(data).not.toHaveProperty(key);
        expect(cm.findMany).not.toHaveBeenCalled();
    });

    it('maps a concurrent double promotion (P2002) to the already-a-co-manager conflict', async () => {
        cm.create.mockRejectedValue(Object.assign(new Error('unique'), { name: 'PrismaClientKnownRequestError', code: 'P2002' }));
        expect(await promoteParticipantToCoManager('evt', 7)).toEqual({
            error: 'That player is already a co-manager.',
            code: 'conflict',
        });
    });

    it('maps a player removed mid-promotion (P2003) to not found', async () => {
        cm.create.mockRejectedValue(Object.assign(new Error('fk'), { name: 'PrismaClientKnownRequestError', code: 'P2003' }));
        expect(await promoteParticipantToCoManager('evt', 7)).toMatchObject({ error: 'Player not found', code: 'not_found' });
    });

    it('does not split a surrogate pair when cutting the name', async () => {
        // 39 units + one emoji (2 units) would be 41: the emoji is dropped whole.
        mockPrisma.participant.findFirst.mockResolvedValue(player({ name: `${'x'.repeat(39)}\u{1F600}` }));
        await promoteParticipantToCoManager('evt', 7);
        expect(cm.create.mock.calls[0][0].data.name).toBe('x'.repeat(39));
        // 38 units + one emoji is exactly 40: kept.
        mockPrisma.participant.findFirst.mockResolvedValue(player({ name: `${'x'.repeat(38)}\u{1F600}` }));
        await promoteParticipantToCoManager('evt', 7);
        expect(cm.create.mock.calls[1][0].data.name).toBe(`${'x'.repeat(38)}\u{1F600}`);
    });

    it('falls back to "Player" for a whitespace-only name', async () => {
        mockPrisma.participant.findFirst.mockResolvedValue(player({ name: '   ' }));
        await promoteParticipantToCoManager('evt', 7);
        expect(cm.create.mock.calls[0][0].data.name).toBe('Player');
    });

    it('turns an unexpected failure into a generic message', async () => {
        cm.create.mockRejectedValue(new Error('secret db detail'));
        expect(await promoteParticipantToCoManager('evt', 7)).toEqual({
            error: 'Could not make that player a co-manager. Please try again.',
        });
    });
});
