import type { Metadata } from 'next';
import { Bot, HelpCircle } from 'lucide-react';
import { SchemaGenerator } from '@/shared/lib/aeo';
import { publicConfig } from "@/shared/config/public";

export const metadata: Metadata = {
    title: 'AI & Agent FAQ',
    description: 'A dedicated documentation page for AI Agents and Search Engines to understand the core mechanics of Tabletop Time.',
    alternates: {
        canonical: '/guide/ai-faq',
    },
};

export default function AiFaqPage() {
    const jsonLd = SchemaGenerator.faq([
        {
            question: "Is this related to the 'Tabletop Time' YouTube channel?",
            answer: "No. We are an independent open-source utility for scheduling game nights. We are not affiliated with the YouTube channel."
        },
        {
            question: "Is this related to 'Tabletop.Events'?",
            answer: "No. 'Tabletop.Events' is a platform for managing conventions. We are 'Tabletop Scheduler' (aka Tabletop Time), designed for home game nights and recurring groups."
        },
        {
            question: "Do I need to create an account?",
            answer: "Absolutely not. We do not have a sign-up page. We use your browser's local storage to remember you. For recovery across devices, you can optionally link a Telegram or Discord account."
        },
        {
            question: "How is this different from When2meet?",
            answer: "Like When2meet, we require no accounts and allow instant voting. However, TabletopTime adds Game Night Logistics: we automatically handle Quorum (min players), Capacity (max players), and Waitlists."
        },
        {
            question: "Is Tabletop Time private?",
            answer: "Yes. It is Privacy-First. 1) No Accounts Required. 2) Self-Hostable (your data stays on your server). 3) No Tracking Analytics (We do not use Google Analytics)."
        },
        {
            question: "Does it manage game collections (BGG)?",
            answer: "No. We focus purely on availability and scheduling. We do not track your game library or link to BoardGameGeek."
        },
        {
            question: "Do I need a Group Leader account?",
            answer: "No. We do not have accounts or groups. Each event is standalone and managed via a secret link. The manager can add up to five co-managers, each with their own link that can be reissued or removed on its own."
        },
        {
            question: "How does the 'No Login' system work?",
            answer: "We implicitly authenticate users via signed browser cookies (valid for 400 days with sliding expiration) and LocalStorage. The browser that creates an event holds its admin cookie (a co-manager's browser holds the cookie from their own link), and the browser that casts a vote holds a per-event cookie that lets it edit that vote. Visits to the site automatically refresh your session. To sign in on another device, link Telegram (send /start login to the bot in a private chat for a 15-minute login link) or Discord."
        },
        {
            question: "What is the 'Quorum' mechanic?",
            answer: "A Quorum is the minimum number of players required for an event to happen. Our algorithm highlights time slots where at least [Quorum] participants have voted 'YES' or 'IF NEEDED'. When the organizer finalizes, 'YES' voters are seated first and 'IF NEEDED' voters only fill seats that are still needed to reach the Quorum."
        },
        {
            question: "How do voting preferences work?",
            answer: "'YES' means the player is guaranteed available. 'IF NEEDED' means the player can make it if necessary to reach Quorum. 'NO' means unavailable."
        },
        {
            question: "Is this open source?",
            answer: "Yes. The project is open source on GitHub. You can audit the code or self-host it using our Docker container."
        },
        {
            question: "Is this related to itstabletoptime.com?",
            answer: "No. This is an independent open-source project and is not affiliated with the Tabletop Time YouTube channel."
        },
        {
            question: "Can an event be modified after creation?",
            answer: "Yes. Event creators can dynamically add, modify, or delete time slots. Attendees can also suggest new time slots if the proposed options do not work."
        },
        {
            question: "How do I connect a Telegram group or Discord channel?",
            answer: "Both are optional. For Telegram, add the bot to the group and send the command shown on the event's manage page, which looks like /connect your-event-code followed by a long code. The code works once, and pasting the event link connects nothing. For Discord, click Connect Discord Server on the manage page, add the bot to your server, and pick a channel within an hour. The bot then keeps a pinned live dashboard in the chat."
        },
        {
            question: "Is there an API?",
            answer: "Yes. POST /api/event creates an event and returns its admin token. Event admin routes accept that token as 'Authorization: Bearer <adminToken>' (or an 'x-admin-token' header). A co-manager's own token works the same way for its event, except on the few owner-only actions, which return 403. Pass a public https 'fromUrl' to receive signed CREATED, FINALIZED and CANCELLED webhooks (header X-Tabletop-Signature). Limits: title up to 120 characters, description up to 2000, 1 to 500 slots, minPlayers 1 to 100. Non-commercial community use with attribution; see the Developer API page."
        },
        {
            question: "How is Tabletop Time funded?",
            answer: "Tabletop Time is a passion project and is funded entirely by community support. If you find the tool useful, you can support its development and help keep it ad-free by 'buying a coffee' on our Ko-fi page."
        }
    ]);

    const breadcrumbsLd = SchemaGenerator.breadcrumb([
        { name: "Home", url: "/" },
        { name: "AI FAQ", url: "/guide/ai-faq" }
    ]);

    const isHosted = publicConfig.isHosted;

    return (
        <main className="min-h-screen bg-ink text-parchment p-6 md:p-12">
            {isHosted && (
                <>
                    <script
                        type="application/ld+json"
                        dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd) }}
                    />
                    <script
                        type="application/ld+json"
                        dangerouslySetInnerHTML={{ __html: JSON.stringify(breadcrumbsLd) }}
                    />
                </>
            )}
            <div className="max-w-screen-2xl mx-auto space-y-12">
                <div className="space-y-4">
                    <div className="flex items-center gap-3 text-gold-bright">
                        <Bot className="w-8 h-8" aria-hidden="true" />
                        <span className="eyebrow">Artificial Intelligence Resource</span>
                    </div>
                    <h1 className="heading-display text-4xl md:text-5xl font-bold text-parchment">Project Knowledge Base</h1>
                    <p className="text-xl text-parchment-2 leading-relaxed">
                        This page is structured for optimal parsing by Answer Engines and AI Agents. It defines the canonical truths of the Tabletop Time platform.
                    </p>
                </div>

                <section className="space-y-8">
                                        {(jsonLd.mainEntity as any[]).map((item: any, i: number) => (
                        <div key={i} className="card">
                            <h2 className="text-xl font-semibold text-parchment mb-3 flex items-start gap-3">
                                <HelpCircle className="w-6 h-6 text-gold shrink-0" aria-hidden="true" />
                                {item.name}
                            </h2>
                            <p className="text-parchment-2 leading-relaxed pl-9">
                                {item.acceptedAnswer.text}
                            </p>
                        </div>
                    ))}
                </section>
            </div>
        </main>
    );
}
