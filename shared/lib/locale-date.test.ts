import { describe, it, expect } from 'vitest';
import { formatLocaleDate, readerLocale, FALLBACK_LOCALE, type DatePreset } from './locale-date';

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
        const presets: DatePreset[] = ['weekdayMonthDay', 'fullDate', 'fullDateYear', 'monthDay', 'monthDayYear', 'monthYear', 'monthShort', 'dateTime', 'weekdayMonthDayTime'];
        for (const p of presets) expect(formatLocaleDate(d, p, 'en-US')).toMatch(/Nov/);
    });
});

describe('readerLocale', () => {
    it('falls back when there is no navigator', () => {
        expect(readerLocale()).toBe(FALLBACK_LOCALE);
    });
});
