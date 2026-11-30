"use client";

import { useEffect, useState } from "react";
import { FALLBACK_LOCALE, readerLocale } from "../locale-date";

/**
 * The reader's locale, available after mount. The server render and the first client
 * render both use the fallback, so hydration never mismatches; the locale swaps in
 * right after.
 */
export function useReaderLocale(): string {
    const [locale, setLocale] = useState(FALLBACK_LOCALE);
    useEffect(() => {
        setLocale(readerLocale());
    }, []);
    return locale;
}
