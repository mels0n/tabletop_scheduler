import { describe, it, expect } from 'vitest';
import {
    MAX_CO_MANAGERS,
    coManagerIdSchema,
    coManagerNameSchema,
    canReissueCoManager,
    coManagerSelect,
    descendantIds,
    toCoManagerDto,
    toCoManagerDtos,
} from './co-managers';

describe('co-manager rules', () => {
    it('caps an event at 5 co-managers', () => {
        expect(MAX_CO_MANAGERS).toBe(5);
    });

    it('trims names and enforces 1 to 40 characters', () => {
        expect(coManagerNameSchema.parse('  Sam ')).toBe('Sam');
        expect(coManagerNameSchema.safeParse('   ').success).toBe(false);
        expect(coManagerNameSchema.safeParse('x'.repeat(40)).success).toBe(true);
        expect(coManagerNameSchema.safeParse('x'.repeat(41)).success).toBe(false);
    });

    it('accepts base62 ids and rejects anything else', () => {
        expect(coManagerIdSchema.safeParse('aZ09'.repeat(5)).success).toBe(true);
        expect(coManagerIdSchema.safeParse('../etc').success).toBe(false);
        expect(coManagerIdSchema.safeParse('').success).toBe(false);
    });

    it('never selects the token hash', () => {
        expect(Object.keys(coManagerSelect)).not.toContain('tokenHash');
    });

    it('maps a row to a DTO with booleans instead of platform ids', () => {
        const createdAt = new Date('2026-11-01T00:00:00Z');
        const dto = toCoManagerDto({ id: 'a', name: 'Sam', chatId: '555', discordId: null, createdAt, lastUsedAt: null, addedById: null, participantId: null, participant: null });
        expect(dto).toEqual({
            id: 'a', name: 'Sam', createdAt, lastUsedAt: null, hasTelegram: true, hasDiscord: false,
            addedByName: null, addedByViewer: false, addedCount: 0, canReissue: false, participantId: null, participantName: null,
        });
    });
});

describe('co-manager tracking', () => {
    const createdAt = new Date('2026-11-01T00:00:00Z');
    const mk = (id: string, name: string, addedById: string | null) => ({
        id, name, chatId: null, discordId: null, createdAt, lastUsedAt: null, addedById, participantId: null, participant: null,
    });
    // a (owner) -> b -> c, and d (owner)
    const rows = [mk('a', 'Ann', null), mk('b', 'Bo', 'a'), mk('c', 'Cy', 'b'), mk('d', 'Di', null)];

    it('finds every descendant, transitively, and not the root or unrelated rows', () => {
        expect(descendantIds(rows, 'a').sort()).toEqual(['b', 'c']);
        expect(descendantIds(rows, 'b')).toEqual(['c']);
        expect(descendantIds(rows, 'd')).toEqual([]);
    });

    it('terminates on a cycle', () => {
        expect(descendantIds([{ id: 'x', addedById: 'y' }, { id: 'y', addedById: 'x' }], 'x')).toEqual(['y']);
    });

    it('allows reissue for the owner, the holder and any ancestor, never a sibling or a descendant', () => {
        expect(canReissueCoManager(rows, { role: 'owner' }, 'c')).toBe(true);
        expect(canReissueCoManager(rows, { role: 'co-manager', coManagerId: 'c' }, 'c')).toBe(true);
        expect(canReissueCoManager(rows, { role: 'co-manager', coManagerId: 'b' }, 'c')).toBe(true);
        expect(canReissueCoManager(rows, { role: 'co-manager', coManagerId: 'a' }, 'c')).toBe(true);
        expect(canReissueCoManager(rows, { role: 'co-manager', coManagerId: 'd' }, 'c')).toBe(false);
        expect(canReissueCoManager(rows, { role: 'co-manager', coManagerId: 'c' }, 'a')).toBe(false);
    });

    it('builds the viewer-specific list', () => {
        const dtos = toCoManagerDtos(rows, { role: 'co-manager', coManagerId: 'a' });
        const byId = Object.fromEntries(dtos.map((d) => [d.id, d]));
        expect(byId.b).toMatchObject({ addedByName: 'Ann', addedByViewer: true, addedCount: 1, canReissue: true });
        expect(byId.c).toMatchObject({ addedByName: 'Bo', addedByViewer: false, canReissue: true });
        expect(byId.d).toMatchObject({ addedByName: null, canReissue: false });
        expect(byId.a).toMatchObject({ addedCount: 2, canReissue: true });
    });
});
