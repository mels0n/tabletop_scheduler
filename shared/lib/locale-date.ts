/**
 * Locale-aware date formatting for text the browser renders for a reader.
 *
 * Readers who use their browser's page translation expect dates in their own
 * convention, and a numeric "11/12" is ambiguous between Nov 12 and 11 Dec. Every
 * preset therefore spells the month out. Bot and chat messages go to a whole group
 * and stay pinned to en-US elsewhere; this module is for browser-rendered text.
 */

export type DatePreset =
    | "weekdayMonthDay"
    | "fullDate"
    | "fullDateYear"
    | "monthDay"
    | "monthDayYear"
    | "monthYear"
    | "monthShort"
    | "dateTime"
    | "weekdayMonthDayTime"
    | "time"
    | "hour"
    | "weekdayShort";

const PRESETS: Record<DatePreset, Intl.DateTimeFormatOptions> = {
    weekdayMonthDay: { weekday: "short", month: "short", day: "numeric" },
    fullDate: { weekday: "long", month: "long", day: "numeric" },
    fullDateYear: { weekday: "long", month: "long", day: "numeric", year: "numeric" },
    monthDay: { month: "short", day: "numeric" },
    monthDayYear: { month: "short", day: "numeric", year: "numeric" },
    monthYear: { month: "long", year: "numeric" },
    monthShort: { month: "short" },
    dateTime: { month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" },
    weekdayMonthDayTime: { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" },
    time: { hour: "numeric", minute: "2-digit" },
    hour: { hour: "numeric" },
    weekdayShort: { weekday: "short" },
};

/** Locale used before the reader's own is known (server render, first client render). */
export const FALLBACK_LOCALE = "en-US";

/** The reader's preferred locale, or the fallback when it is unavailable or invalid. */
export function readerLocale(): string {
    if (typeof navigator === "undefined" || !navigator.language) return FALLBACK_LOCALE;
    try {
        return Intl.DateTimeFormat.supportedLocalesOf(navigator.language)[0] ?? FALLBACK_LOCALE;
    } catch {
        return FALLBACK_LOCALE;
    }
}

/** Formats a date with a preset in the given locale (default: the reader's). */
export function formatLocaleDate(
    date: Date | string | number,
    preset: DatePreset,
    locale: string = readerLocale(),
): string {
    return new Intl.DateTimeFormat(locale, PRESETS[preset]).format(new Date(date));
}
