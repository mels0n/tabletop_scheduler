"use client";

import { installTranslationGuard } from "@/shared/lib/translation-guard";

// Runs when this module loads in the browser, before React hydrates the page.
installTranslationGuard();

/** Renders nothing; mounting it from the root layout pulls the guard into the client bundle. */
export function TranslationGuard() {
    return null;
}
