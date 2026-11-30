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
    | "hourCompact"
    | "weekdayShort";

const PRESETS: Record<Exclude<DatePreset, "hourCompact">, Intl.DateTimeFormatOptions> = {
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

let cachedRaw: string | undefined;
let cachedLocale = FALLBACK_LOCALE;

/** The reader's preferred locale, or the fallback when it is unavailable or invalid. */
export function readerLocale(): string {
    const raw = typeof navigator === "undefined" ? undefined : navigator.language;
    if (!raw) return FALLBACK_LOCALE;
    if (raw === cachedRaw) return cachedLocale;
    let resolved: string;
    try {
        resolved = Intl.DateTimeFormat.supportedLocalesOf(raw)[0] ?? FALLBACK_LOCALE;
    } catch {
        resolved = FALLBACK_LOCALE;
    }
    cachedRaw = raw;
    cachedLocale = resolved;
    return resolved;
}

const formatters = new Map<string, Intl.DateTimeFormat>();

function formatterFor(locale: string, preset: Exclude<DatePreset, "hourCompact">): Intl.DateTimeFormat {
    const key = `${locale}|${preset}`;
    let formatter = formatters.get(key);
    if (!formatter) {
        formatter = new Intl.DateTimeFormat(locale, PRESETS[preset]);
        formatters.set(key, formatter);
    }
    return formatter;
}

/**
 * A compact hour for tight calendar cells: "3p" or "10a" in 12-hour locales, the bare
 * hour ("15") in 24-hour locales. A 12-hour locale whose day period is not a Latin AM/PM
 * (Korean "오후", Traditional Chinese "下午", Malay "PG"/"PTG") gets the full localized hour
 * instead, since a single character of its day period would be meaningless or wrong.
 */
function formatHourCompact(date: Date, locale: string): string {
    const formatter = formatterFor(locale, "hour");
    const parts = formatter.formatToParts(date);
    const hour = parts.find((p) => p.type === "hour")?.value ?? "";
    const { hourCycle, hour12 } = formatter.resolvedOptions();
    const twelveHour = hourCycle ? hourCycle === "h11" || hourCycle === "h12" : hour12 === true;
    if (!twelveHour) return hour;
    const period = parts.find((p) => p.type === "dayPeriod")?.value ?? "";
    // Only a real AM/PM marker ("AM", "pm", "a.m.", "p. m.") shortens to one letter.
    const amPm = /^([ap])\.?\s?m\b/i.exec(period);
    if (!amPm) return formatter.format(date);
    return `${hour}${amPm[1].toLowerCase()}`;
}

/** Formats a date with a preset in the given locale (default: the reader's). */
export function formatLocaleDate(
    date: Date | string | number,
    preset: DatePreset,
    locale: string = readerLocale(),
): string {
    const value = new Date(date);
    if (preset === "hourCompact") return formatHourCompact(value, locale);
    return formatterFor(locale, preset).format(value);
}

/** Short weekday names for a Sunday-first calendar grid, in the given locale. */
export function weekdayLabels(locale: string): string[] {
    // 2023-01-01 was a Sunday; labels follow the Sunday-first grid.
    return Array.from({ length: 7 }, (_, i) => formatLocaleDate(new Date(2023, 0, 1 + i), "weekdayShort", locale));
}

/** A blog post date such as "January 1, 2026". Pinned to UTC and en-US so the post date never shifts by timezone. */
export function formatPostDate(date: Date | string | number): string {
    return new Date(date).toLocaleDateString("en-US", { year: "numeric", month: "long", day: "numeric", timeZone: "UTC" });
}
