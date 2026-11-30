
import { Metadata } from 'next';
import Link from 'next/link';
import { ArrowLeft, Lock, RefreshCw } from 'lucide-react';
import { SchemaGenerator } from '@/shared/lib/aeo';

export const metadata: Metadata = {
    title: 'Understanding Magic Links',
    description: 'Learn how Tabletop Time uses secure, passwordless Magic Links via Telegram and Discord to manage your identity and recover access to events.',
    alternates: {
        canonical: '/guide/magic-links',
    },
};

export default function MagicLinksPage() {
    const jsonLd = SchemaGenerator.article({
        headline: "Understanding Magic Links: Passwordless Auth for Tabletop Time",
        description: "How Tabletop Time uses secure links instead of passwords to keep your account safe and frictionless.",
        datePublished: "2026-03-04T00:00:00.000Z" // Static date for SEO freshness consistency
    });

    const breadcrumbsLd = SchemaGenerator.breadcrumb([
        { name: "Home", url: "/" },
        { name: "Magic Links Guide", url: "/guide/magic-links" }
    ]);

    return (
        <main className="min-h-screen bg-ink text-parchment py-12 px-4 md:px-8">
            <script
                type="application/ld+json"
                dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd) }}
            />
            <script
                type="application/ld+json"
                dangerouslySetInnerHTML={{ __html: JSON.stringify(breadcrumbsLd) }}
            />

            <div className="max-w-screen-2xl mx-auto">
                <Link href="/" className="inline-flex items-center text-gold hover:text-gold-bright mb-8 transition-colors group">
                    <ArrowLeft className="w-4 h-4 mr-2 group-hover:-translate-x-1 transition-transform" aria-hidden="true" />
                    Back to Home
                </Link>

                <article className="prose prose-lg max-w-none">
                    <h1 className="heading-display text-4xl md:text-5xl font-bold text-parchment mb-6">
                        Understanding Magic Links
                    </h1>

                    <p className="lead text-xl text-parchment-2 mb-8">
                        Tabletop Time uses a <strong>passwordless</strong> authentication system. Instead of usernames and passwords, we use secure &quot;Magic Links&quot; sent to your Telegram or Discord to verify your identity.
                    </p>

                    <div className="bg-surface border border-line rounded-card p-6 mb-10 not-prose">
                        <h3 className="text-lg font-semibold text-gold-bright mb-2 flex items-center gap-2">
                            <Lock className="w-5 h-5" aria-hidden="true" /> Why no passwords?
                        </h3>
                        <p className="text-parchment-2">
                            We believe you shouldn&apos;t need another password for a tool you use once a week. By verifying ownership of your Telegram/Discord account, we can prove it&apos;s you without storing sensitive credentials.
                        </p>
                    </div>

                    <h2>Use Case 1: Sync & Recover (My Events)</h2>
                    <p className="italic text-parchment-2">Best for: Logging in to view all your events at once.</p>

                    <p>
                        If you are on a new device or your cookies have been cleared, you can recover access to your entire event history via the <strong>My Events</strong> (Profile) page.
                    </p>
                    <p>
                        The header of that page always shows two status pills. Already synced with a platform? You&apos;ll see a solid <strong>&quot;Telegram Synced&quot;</strong> or <strong>&quot;Discord Synced&quot;</strong> pill, and clicking it lets you <strong>disconnect this browser</strong> (a simple sign-out: your events and votes are kept, and you can reconnect anytime). Not synced yet? You&apos;ll see a dashed <strong>&quot;Connect&quot;</strong> pill instead.
                    </p>
                    <ol>
                        <li>Navigate to the <Link href="/profile">My Events</Link> page.</li>
                        <li>Click <strong>&quot;Connect Telegram&quot;</strong> (opens a private chat with the bot and sends <code>/start login</code>, so the bot DMs you a login link) or <strong>&quot;Connect Discord&quot;</strong> (starts the Discord sign-in).</li>
                        <li>For Telegram, the bot will DM you a <strong>Global Magic Link</strong>, valid for 15 minutes. Click it to log in. You can also send <code>/start login</code> to the bot yourself, in a private chat only. Discord logs you in directly once you authorize.</li>
                    </ol>
                    <p>
                        This will restore your <strong>Event List</strong> and your <strong>Voting Identity</strong> (allowing you to edit votes you linked to that Telegram or Discord account).
                    </p>

                    <hr className="my-8 border-line" />

                    <h2>Use Case 2: Per-Event Sync Badges</h2>
                    <p className="italic text-parchment-2">Best for: seeing at a glance which events follow you across devices, and fixing the ones that don&apos;t.</p>

                    <p>
                        Every card on <strong>My Events</strong> also carries its own badge, separate from the header pills: a colored <strong>&quot;Telegram Synced&quot;</strong> / <strong>&quot;Discord Synced&quot;</strong> badge means that event&apos;s vote is tied to your verified identity, while a gray <strong>&quot;This Device Only&quot;</strong> badge means it only exists in this browser&apos;s local history.
                    </p>
                    <p>
                        Events you manage also show a separate gold <strong>&quot;Manager&quot;</strong> badge alongside any sync badges, marking your role there. It doesn&apos;t by itself mean your identity is linked, a managed event with no linked participant still just shows &quot;Manager&quot; (never &quot;This Device Only&quot;, since it&apos;s already tied to the event on the server).
                    </p>
                    <p>
                        Click a badge to act on it: a gray badge opens a menu to <strong>link</strong> the event to whichever platform(s) you&apos;re synced with, and a colored badge opens a menu to <strong>unlink</strong> it. Linking requires you to have already voted on that event from this browser (so there&apos;s a participant row to stamp, and this browser can prove the vote is yours), and you can only unlink your own identity, never someone else&apos;s.
                    </p>

                    <hr className="my-8 border-line" />

                    <h2>Use Case 3: Linking While You Vote</h2>
                    <p className="italic text-parchment-2">Best for: getting a new vote linked automatically instead of fixing it afterward.</p>

                    <p>
                        If your browser is already synced when you vote, the vote form shows a <strong>&quot;Will link to Telegram/Discord&quot;</strong> indicator next to a checkbox, checked by default. Leave it checked and your vote is stamped with your synced identity automatically. Uncheck it if you&apos;d rather that particular vote stay anonymous and device-only.
                    </p>
                    <p>
                        Voted before syncing, or opted out and changed your mind? The event page shows a dismissible banner offering to link that event whenever your browser is synced but your participant row on it isn&apos;t linked yet.
                    </p>

                    <hr className="my-8 border-line" />

                    <h2>Use Case 4: Manager Recovery</h2>
                    <p className="italic text-parchment-2">Best for: Quickly switching devices for a specific event.</p>

                    <p>
                        Viewing your event&apos;s Manage Page and want to switch to your phone?
                    </p>
                    <ol>
                        <li>On the Manage Page, look for the <strong>Manager Recovery</strong> box. If you have not linked an account there yet, click <strong>&quot;Register for Magic Links&quot;</strong> (Telegram) or <strong>&quot;Recover with Discord&quot;</strong> first.</li>
                        <li>Click <strong>&quot;Send Magic Link&quot;</strong>.</li>
                        <li>The bot DMs a <strong>login link</strong>, valid for 15 minutes, to each account linked as this event&apos;s manager, along with a link to the Manage Page.</li>
                        <li>Opening the login link signs that browser in with your Telegram or Discord identity, which unlocks the Manage Page of the events that identity manages. Nothing is reset: your existing manager access keeps working.</li>
                    </ol>

                    <hr className="my-8 border-line" />

                    <h2>Use Case 5: I&apos;m Locked Out</h2>
                    <p className="italic text-parchment-2">Best for: Recovering access when cookies are gone.</p>

                    <p>
                        If you are viewing an event you created but appear as a <em>Participant</em> (no admin controls):
                    </p>
                    <ol>
                        <li>Scroll to the bottom of the Vote Page, under <strong>&quot;Are you the organizer?&quot;</strong>.</li>
                        <li>Click the small link: <strong>&quot;Lost Manager Link?&quot;</strong>.</li>
                        <li>Choose Telegram or Discord and enter your Telegram handle or Discord username.</li>
                        <li>If it matches the manager account linked to this event, the bot sends a login link to that account&apos;s DMs. Typing a handle never links anything by itself: this works only if you linked your Telegram or Discord account as the manager beforehand.</li>
                        <li>Co-managers recover through the same form: if you are a co-manager and linked your own Telegram or Discord from the Managers card, type that handle and the login link goes to your DMs.</li>
                    </ol>

                    <div className="bg-surface border-l-2 border-gold p-4 rounded-none mt-8 not-prose">
                        <h4 className="font-bold text-gold-bright flex items-center gap-2 mb-1">
                            <RefreshCw className="w-4 h-4" aria-hidden="true" /> Technical Insight
                        </h4>
                        <p className="text-sm text-parchment-2">
                            We use two layers of storage: <strong>Cookies</strong> (signed, HTTP-only server auth that stays valid for 400 days and refreshes each time you visit) and <strong>LocalStorage</strong> (to auto-fill your name and remember your specific votes on a device). Magic Links restore your signed identity cookie, which brings back your linked events and votes.
                        </p>
                    </div>

                </article>
            </div>
        </main>
    );
}
