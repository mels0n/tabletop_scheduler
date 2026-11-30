import { describe, it, expect, afterEach, vi } from 'vitest';
import { formatLocaleDate, formatPostDate, weekdayLabels, readerLocale, FALLBACK_LOCALE, type DatePreset } from './locale-date';

const d = new Date(2026, 10, 12, 15, 30); // Nov 12 2026, local time

describe('formatLocaleDate', () => {
    it('spells out the month so the day and month cannot be confused', () => {
        expect(formatLocaleDate(d, 'monthDayYear', 'en-US')).toBe('Nov 12, 2026');
        expect(formatLocaleDate(d, 'monthDayYear', 'de-DE')).toMatch(/12\..*Nov.*2026/);
        expect(formatLocaleDate(d, 'fullDate', 'en-US')).toBe('Thursday, November 12');
    });

    it('follows the locale it is given', () => {
        expect(formatLocaleDate(d, 'monthYear', 'fr-FR')).toBe('novembre 2026');
        expect(formatLocaleDate(d, 'time', 'en-US')).toMatch(/3:30\sPM/);
        expect(formatLocaleDate(d, 'time', 'de-DE')).toBe('15:30');
    });

    it('accepts strings and timestamps', () => {
        expect(formatLocaleDate(d.getTime(), 'monthDay', 'en-US')).toBe('Nov 12');
        expect(formatLocaleDate(d.toISOString(), 'monthDay', 'en-US')).toBe('Nov 12');
    });

    it('formats every preset without a numeric-only month', () => {
        const withMonth: DatePreset[] = ['weekdayMonthDay', 'fullDate', 'fullDateYear', 'monthDay', 'monthDayYear', 'monthYear', 'monthShort', 'dateTime', 'weekdayMonthDayTime'];
        for (const p of withMonth) expect(formatLocaleDate(d, p, 'en-US')).toMatch(/Nov/);
    });

    it('formats the time, hour and weekday presets', () => {
        expect(formatLocaleDate(d, 'time', 'en-US')).toMatch(/^3:30\sPM$/);
        expect(formatLocaleDate(d, 'hour', 'en-US')).toMatch(/^3\sPM$/);
        expect(formatLocaleDate(d, 'weekdayShort', 'en-US')).toBe('Thu');
        expect(formatLocaleDate(d, 'weekdayShort', 'de-DE')).toMatch(/^Do/);
    });

    it('formats the compact hour for 12-hour and 24-hour locales', () => {
        expect(formatLocaleDate(new Date(2026, 10, 12, 15), 'hourCompact', 'en-US')).toBe('3p');
        expect(formatLocaleDate(new Date(2026, 10, 12, 10), 'hourCompact', 'en-US')).toBe('10a');
        expect(formatLocaleDate(new Date(2026, 10, 12, 15), 'hourCompact', 'de-DE')).toBe('15');
    });

    it('uses the full localized hour when the day period is not a Latin AM/PM', () => {
        const date = new Date(2026, 10, 12, 15);
        // Both are 12-hour locales whose day period is not Latin (오후, 下午).
        for (const locale of ['ko-KR', 'zh-TW']) {
            const compact = formatLocaleDate(date, 'hourCompact', locale);
            expect(compact).toBe(formatLocaleDate(date, 'hour', locale));
            expect(compact).not.toMatch(/^\d+\D$/);
        }
    });
});

describe('weekdayLabels', () => {
    it('is Sunday-first with seven entries', () => {
        const labels = weekdayLabels('en-US');
        expect(labels).toHaveLength(7);
        expect(labels[0]).toBe('Sun');
        expect(labels[6]).toBe('Sat');
    });
});

describe('formatPostDate', () => {
    it('renders the UTC day whatever the process timezone is', () => {
        const prev = process.env.TZ;
        process.env.TZ = 'America/Los_Angeles';
        try {
            expect(formatPostDate('2026-01-01')).toBe('January 1, 2026');
            expect(formatPostDate(new Date('2026-01-01T00:00:00Z'))).toBe('January 1, 2026');
        } finally {
            if (prev === undefined) delete process.env.TZ;
            else process.env.TZ = prev;
        }
    });
});

describe('readerLocale', () => {
    afterEach(() => {
        vi.unstubAllGlobals();
    });

    it('uses the browser language when it is supported', () => {
        vi.stubGlobal('navigator', { language: 'de-DE' });
        expect(readerLocale()).toBe('de-DE');
    });

    it('falls back for an invalid language tag', () => {
        vi.stubGlobal('navigator', { language: '!!invalid' });
        expect(readerLocale()).toBe(FALLBACK_LOCALE);
    });

    it('falls back when navigator is undefined', () => {
        vi.stubGlobal('navigator', undefined);
        expect(readerLocale()).toBe(FALLBACK_LOCALE);
    });

    it('follows a language change after a first lookup', () => {
        vi.stubGlobal('navigator', { language: 'fr-FR' });
        expect(readerLocale()).toBe('fr-FR');
        vi.stubGlobal('navigator', { language: 'de-DE' });
        expect(readerLocale()).toBe('de-DE');
    });
});
