import type { Metadata, Viewport } from "next";
import { Cormorant_SC, Spectral } from "next/font/google";
import "./globals.css";

export const viewport: Viewport = {
    themeColor: [
        { media: "(prefers-color-scheme: light)", color: "#0F1626" },
        { media: "(prefers-color-scheme: dark)", color: "#0F1626" }
    ],
    width: "device-width",
    initialScale: 1,
    viewportFit: "cover",
};

/**
 * Tome typefaces via next/font/google: downloaded at build time and served
 * from this origin, so pages make no request to Google at runtime.
 */
const display = Cormorant_SC({
    weight: ["600", "700"],
    subsets: ["latin"],
    display: "swap",
    variable: "--font-display",
});

const text = Spectral({
    weight: ["400", "500", "600"],
    subsets: ["latin"],
    display: "swap",
    variable: "--font-text",
});

const isHosted = publicConfig.isHosted;

/**
 * @constant metadata
 * @description Metadata configuration for Next.js SEO and social sharing cards.
 * @property {string} robots - Dynamically configured to index only the hosted instance.
 */
export const metadata: Metadata = {
    authors: [{ name: "Christopher Melson", url: "https://chris.melson.us/" }],
    creator: "Christopher Melson",
    metadataBase: new URL(publicConfig.baseUrl || 'http://localhost:3000'),
    title: {
        template: '%s | Tabletop Time',
        default: isHosted
            ? 'Tabletop Time - Free D&D Session Scheduler & RPG Game Night Planner'
            : 'Tabletop Time',
    },
    description: isHosted
        ? "The privacy-first D&D session scheduler. Plan RPG campaigns, Magic: The Gathering nights, and board game events without logins. Free, open-source, and integrated with Discord."
        : "Coordinate D&D and board game sessions without the chaos.",
    alternates: {
        canonical: publicConfig.baseUrl ?? undefined,
    },
    robots: isHosted ? "index, follow" : "noindex, nofollow",
    applicationName: "Tabletop Scheduler",
    appleWebApp: {
        capable: true,
        title: "Tabletop",
        statusBarStyle: "black-translucent",
    },
    formatDetection: {
        telephone: false,
    },
    keywords: isHosted
        ? ["D&D session scheduler", "RPG game night planner", "Magic: The Gathering event scheduler", "MTG Commander night planner", "Tabletop game calendar", "D&D", "Board Games", "Event Planner"]
        : ["Tabletop Scheduler"],
    openGraph: isHosted ? {
        type: "website",
        locale: "en_US",
        url: publicConfig.baseUrl ?? undefined,
        title: "Tabletop Time - Free RPG & MTG Game Night Planner",
        description: "The free D&D session scheduler and RPG game night planner. Coordinate Magic: The Gathering events, Commander nights, and tabletop game calendars without the headache.",
        siteName: "Tabletop Time",
    } : undefined,
    twitter: isHosted ? {
        card: "summary_large_image",
        title: "Tabletop Time - Free RPG & MTG Game Night Planner",
        description: "The free D&D session scheduler and RPG game night planner. Coordinate Magic: The Gathering events, Commander nights, and tabletop game calendars without the headache.",
    } : undefined,
};

import { Navbar } from "@/components/Navbar";
import Script from "next/script";
import { publicConfig } from "@/shared/config/public";



/**
 * @component RootLayout
 * @description The root layout wrapper for the application.
 * Handles global styles, font injection, and global providers (Navbar, Footer, etc.).
 *
 * @param {Object} props - The component props.
 * @param {React.ReactNode} props.children - The child components (pages) to render.
 */
import { Footer } from "@/components/Footer";
import { TranslationGuard } from "@/shared/ui/TranslationGuard";

// ... (existing imports)

export default function RootLayout({
    children,
}: Readonly<{
    children: React.ReactNode;
}>) {


    return (
        <html lang="en">
            <body className={`${display.variable} ${text.variable} font-sans min-h-screen flex flex-col bg-ink text-parchment`}>

                <TranslationGuard />
                <Navbar />
                <main className="flex-grow">
                    {children}
                </main>
                <Footer />

            </body>

            {isHosted && (
                <Script
                    id="json-ld-schema"
                    type="application/ld+json"
                    dangerouslySetInnerHTML={{
                        __html: JSON.stringify({
                            "@context": "https://schema.org",
                            "@graph": [
                                {
                                    "@type": "WebSite",
                                    "name": "Tabletop Time",
                                    "alternateName": ["TableTop Time", "TableTopTime"],
                                    "url": "https://tabletoptime.us",
                                    "author": {
                                        "@type": "Person",
                                        "name": "Christopher Melson",
                                        "url": "https://chris.melson.us/"
                                    },
                                    "potentialAction": {
                                        "@type": "SearchAction",
                                        "target": {
                                            "@type": "EntryPoint",
                                            "urlTemplate": "https://tabletoptime.us/blog?q={search_term_string}"
                                        },
                                        "query-input": "required name=search_term_string"
                                    }
                                },
                                {
                                    "@type": "Organization",
                                    "name": "Tabletop Time",
                                    "url": "https://tabletoptime.us",
                                    "sameAs": [
                                        "https://github.com/mels0n/tabletop_scheduler"
                                    ],
                                    "logo": {
                                        "@type": "ImageObject",
                                        "url": "https://tabletoptime.us/icon.png"
                                    }
                                }
                            ]
                        })
                    }}
                />
            )}
        </html>
    );
}
