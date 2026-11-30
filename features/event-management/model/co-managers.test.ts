import { describe, it, expect } from 'vitest';
import {
    MAX_CO_MANAGERS,
    coManagerIdSchema,
    coManagerNameSchema,
    coManagerSelect,
    toCoManagerDto,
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
        const dto = toCoManagerDto({ id: 'a', name: 'Sam', chatId: '555', discordId: null, createdAt, lastUsedAt: null });
        expect(dto).toEqual({ id: 'a', name: 'Sam', createdAt, lastUsedAt: null, hasTelegram: true, hasDiscord: false });
    });
});
