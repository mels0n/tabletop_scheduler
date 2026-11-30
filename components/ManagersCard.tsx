"use client";

import { useEffect, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { Check, Copy, KeyRound, Loader2, Send, UserPlus, Users } from "lucide-react";
import {
    addCoManager,
    reissueCoManagerLink,
    removeCoManager,
    startCoManagerTelegramLink,
    unlinkCoManagerPlatform,
} from "@/features/event-management/server/co-managers";
import type { CoManagerDto } from "@/features/event-management";
import { ClientDate } from "@/components/ClientDate";
import { SyncBadge } from "@/components/SyncBadge";

interface ManagersCardProps {
    slug: string;
    ownerHasTelegram: boolean;
    ownerHasDiscord: boolean;
    coManagers: CoManagerDto[];
    viewerRole: "owner" | "co-manager";
    viewerCoManagerId: string | null;
    /** Most co-managers an event can have (`MAX_CO_MANAGERS`); the add form is hidden at the cap. */
    maxCoManagers: number;
    /** Discord OAuth is configured; without it the "Link Discord" button is hidden. */
    discordOAuthEnabled: boolean;
}

/** How long the card refreshes after "Link Telegram" while waiting for the bot to confirm. */
const LINK_POLL_MS = 3000;
const LINK_POLL_MAX_MS = 3 * 60 * 1000;

const NAME_MAX_LENGTH = 40;

const buttonClass =
    "px-3 py-1.5 bg-surface-2 hover:bg-line rounded-control text-xs font-medium text-parchment-2 transition-colors border border-line-strong disabled:opacity-50";

/**
 * @component ManagersCard
 * @description Lists who manages the event and lets any manager add, reissue the link of, or
 * remove a co-manager. Each co-manager has their own admin link, shown once when it is minted.
 * The original manager has no controls here: nobody can remove or replace them.
 */
export function ManagersCard({
    slug,
    ownerHasTelegram,
    ownerHasDiscord,
    coManagers,
    viewerRole,
    viewerCoManagerId,
    maxCoManagers,
    discordOAuthEnabled,
}: ManagersCardProps) {
    const router = useRouter();
    const [name, setName] = useState("");
    const [busyId, setBusyId] = useState<string | null>(null);
    const [adding, setAdding] = useState(false);
    const [error, setError] = useState("");
    const [issued, setIssued] = useState<{ name: string; link: string } | null>(null);
    const [copied, setCopied] = useState(false);

    const [waitingForTelegram, setWaitingForTelegram] = useState(false);
    const self = coManagers.find((cm) => cm.id === viewerCoManagerId);
    const selfHasTelegram = !!self?.hasTelegram;

    // After "Link Telegram" the bot confirms in Telegram, not here: refresh until the row shows it.
    useEffect(() => {
        if (!waitingForTelegram) return;
        if (selfHasTelegram) {
            setWaitingForTelegram(false);
            return;
        }
        const interval = setInterval(() => router.refresh(), LINK_POLL_MS);
        const stop = setTimeout(() => setWaitingForTelegram(false), LINK_POLL_MAX_MS);
        return () => {
            clearInterval(interval);
            clearTimeout(stop);
        };
    }, [waitingForTelegram, selfHasTelegram, router]);

    const atCap = coManagers.length >= maxCoManagers;

    const showLink = (coManagerName: string, link: string) => {
        setIssued({ name: coManagerName, link });
        setCopied(false);
    };

    const handleAdd = async (e: FormEvent) => {
        e.preventDefault();
        setError("");
        setAdding(true);
        try {
            const res = await addCoManager(slug, name);
            if (res.success) {
                showLink(res.coManager.name, res.link);
                setName("");
                router.refresh();
            } else {
                setError(res.error);
            }
        } catch {
            setError("Could not add the co-manager. Please try again.");
        } finally {
            setAdding(false);
        }
    };

    const handleReissue = async (cm: CoManagerDto) => {
        const isSelf = cm.id === viewerCoManagerId;
        const prompt = isSelf
            ? "Reissue your own link? Your current link stops working right away, and your linked Telegram and Discord are disconnected. This browser keeps access with the new link."
            : `Reissue the link for ${cm.name}? Their current link stops working right away, and their linked Telegram and Discord are disconnected too.`;
        if (!confirm(prompt)) return;
        setError("");
        setBusyId(cm.id);
        try {
            const res = await reissueCoManagerLink(slug, cm.id);
            if (res.success) {
                showLink(res.coManager.name, res.link);
                router.refresh();
            } else {
                setError(res.error);
            }
        } catch {
            setError("Could not reissue the link. Please try again.");
        } finally {
            setBusyId(null);
        }
    };

    const handleRemove = async (cm: CoManagerDto) => {
        const isSelf = cm.id === viewerCoManagerId;
        const alsoRemoves =
            cm.addedCount > 0
                ? ` This also removes the ${cm.addedCount} ${cm.addedCount === 1 ? "person" : "people"} ${isSelf ? "you" : "they"} added.`
                : "";
        const prompt = isSelf
            ? `Remove yourself as a co-manager? You will lose access to this page.${alsoRemoves}`
            : `Remove ${cm.name} as a co-manager? Their link stops working right away.${alsoRemoves}`;
        if (!confirm(prompt)) return;
        setError("");
        setBusyId(cm.id);
        try {
            const res = await removeCoManager(slug, cm.id);
            if (!res.success) {
                setError(res.error);
            } else if (res.removedSelf) {
                router.push(`/e/${slug}`);
            } else {
                if (issued?.name === cm.name) setIssued(null);
                router.refresh();
            }
        } catch {
            setError("Could not remove the co-manager. Please try again.");
        } finally {
            setBusyId(null);
        }
    };

    const handleLinkTelegram = async (cm: CoManagerDto) => {
        setError("");
        setBusyId(cm.id);
        try {
            const res = await startCoManagerTelegramLink(slug);
            if (res.success) {
                window.open(res.link, "_blank");
                setWaitingForTelegram(true);
            } else {
                setError(res.error);
            }
        } catch {
            setError("Could not start linking. Please try again.");
        } finally {
            setBusyId(null);
        }
    };

    const handleUnlink = async (cm: CoManagerDto, platform: "telegram" | "discord") => {
        const label = platform === "telegram" ? "Telegram" : "Discord";
        if (!confirm(`Unlink your ${label} account? You stop getting manager messages there and can no longer recover your link with it.`)) return;
        setError("");
        setBusyId(cm.id);
        try {
            const res = await unlinkCoManagerPlatform(slug, platform);
            if (res.success) {
                router.refresh();
            } else {
                setError(res.error);
            }
        } catch {
            setError(`Could not unlink ${label}. Please try again.`);
        } finally {
            setBusyId(null);
        }
    };

    const handleCopy = async () => {
        if (!issued) return;
        try {
            await navigator.clipboard.writeText(issued.link);
            setCopied(true);
            setTimeout(() => setCopied(false), 2000);
        } catch {
            setError("Could not copy the link. Select it and copy it by hand.");
        }
    };

    return (
        <div className="p-4 bg-surface border border-line rounded-card space-y-4">
            <h3 className="font-semibold text-parchment flex items-center gap-2">
                <Users className="size-5 text-gold-bright" aria-hidden="true" />
                Managers
            </h3>

            <ul className="space-y-2">
                <li className="flex flex-wrap items-center gap-2 p-3 bg-field rounded-control border border-line">
                    <span className="font-medium text-parchment">Original manager</span>
                    {viewerRole === "owner" && <span className="text-xs text-gold-bright font-semibold">You</span>}
                    <span className="flex flex-wrap items-center gap-1.5 ml-auto">
                        {ownerHasTelegram && <SyncBadge variant="telegram" />}
                        {ownerHasDiscord && <SyncBadge variant="discord" />}
                    </span>
                </li>

                {coManagers.map((cm) => {
                    const isSelf = cm.id === viewerCoManagerId;
                    const busy = busyId === cm.id;
                    return (
                        <li key={cm.id} className="p-3 bg-field rounded-control border border-line space-y-2">
                            <div className="flex flex-wrap items-center gap-2">
                                <span className="font-medium text-parchment break-all">{cm.name}</span>
                                {isSelf && <span className="text-xs text-gold-bright font-semibold">You</span>}
                                <span className="flex flex-wrap items-center gap-1.5 ml-auto">
                                    {cm.hasTelegram && <SyncBadge variant="telegram" />}
                                    {cm.hasDiscord && <SyncBadge variant="discord" />}
                                </span>
                            </div>
                            <p className="text-xs text-mist">
                                {cm.addedByViewer ? "Added by you" : `Added by ${cm.addedByName ?? "the original manager"}`}
                                {" · "}
                                {cm.lastUsedAt ? (
                                    <>Link last opened <ClientDate date={cm.lastUsedAt} formatStr="PP" /></>
                                ) : (
                                    "Link not opened yet"
                                )}
                            </p>
                            {isSelf && (
                                <div className="flex flex-wrap gap-2">
                                    {cm.hasTelegram ? (
                                        <button type="button" onClick={() => handleUnlink(cm, "telegram")} disabled={busy} className={buttonClass}>
                                            Unlink Telegram
                                        </button>
                                    ) : (
                                        <button type="button" onClick={() => handleLinkTelegram(cm)} disabled={busy || waitingForTelegram} className={`${buttonClass} flex items-center gap-1`}>
                                            <Send className="w-3 h-3" aria-hidden="true" />
                                            {waitingForTelegram ? "Waiting for Telegram..." : "Link Telegram"}
                                        </button>
                                    )}
                                    {cm.hasDiscord ? (
                                        <button type="button" onClick={() => handleUnlink(cm, "discord")} disabled={busy} className={buttonClass}>
                                            Unlink Discord
                                        </button>
                                    ) : discordOAuthEnabled ? (
                                        <a
                                            href={`/api/auth/discord?flow=login&intent=co-manager-link&returnTo=${encodeURIComponent(`/e/${slug}/manage`)}`}
                                            className={buttonClass}
                                        >
                                            Link Discord
                                        </a>
                                    ) : null}
                                </div>
                            )}
                            <div className="flex gap-2">
                                {cm.canReissue && (
                                    <button type="button" onClick={() => handleReissue(cm)} disabled={busy} className={buttonClass}>
                                        {busy ? <Loader2 className="w-3 h-3 animate-spin" /> : "Reissue link"}
                                    </button>
                                )}
                                <button type="button" onClick={() => handleRemove(cm)} disabled={busy} className={buttonClass}>
                                    Remove
                                </button>
                            </div>
                        </li>
                    );
                })}
            </ul>

            {issued && (
                <div className="p-3 bg-maybe-bg border border-maybe rounded-control space-y-2" role="status">
                    <p className="text-xs text-maybe">
                        <b>Link for {issued.name}.</b> It works like their own admin link: whoever opens it can manage
                        this event. Share it privately. It is shown only once, so copy it now.
                    </p>
                    <div className="flex items-center gap-2">
                        <input
                            readOnly
                            value={issued.link}
                            aria-label={`Admin link for ${issued.name}`}
                            onFocus={(e) => e.currentTarget.select()}
                            className="flex-1 min-w-0 bg-field border border-line-strong text-parchment text-xs rounded-control p-2"
                        />
                        <button type="button" onClick={handleCopy} className={`${buttonClass} flex items-center gap-1`}>
                            {copied ? <Check className="w-3 h-3 text-yes" /> : <Copy className="w-3 h-3" />}
                            {copied ? "Copied!" : "Copy"}
                        </button>
                    </div>
                    <button type="button" onClick={() => setIssued(null)} className="text-xs text-mist underline">
                        Done
                    </button>
                </div>
            )}

            {atCap ? (
                <p className="text-xs text-mist">
                    This event has the most co-managers it can have ({maxCoManagers}). Remove one to add another.
                </p>
            ) : (
                <form onSubmit={handleAdd} className="space-y-2">
                    <label htmlFor="co-manager-name" className="block text-xs font-medium text-mist">
                        Add co-manager
                    </label>
                    <div className="flex gap-2">
                        <input
                            id="co-manager-name"
                            type="text"
                            value={name}
                            maxLength={NAME_MAX_LENGTH}
                            onChange={(e) => setName(e.target.value)}
                            placeholder="Name, e.g. Sam"
                            className="flex-1 min-w-0 bg-field border border-line-strong text-parchment text-sm rounded-control p-2.5 focus:ring-gold focus:border-gold"
                        />
                        <button
                            type="submit"
                            disabled={adding || name.trim().length === 0}
                            className="px-3 py-2 bg-gold hover:bg-gold-bright text-on-gold rounded-control text-sm font-medium transition-colors flex items-center gap-2 disabled:opacity-50"
                        >
                            {adding ? <Loader2 className="w-4 h-4 animate-spin" /> : <UserPlus className="w-4 h-4" aria-hidden="true" />}
                            Add
                        </button>
                    </div>
                    <p className="text-xs text-mist flex items-center gap-1">
                        <KeyRound className="w-3 h-3" aria-hidden="true" />
                        Each co-manager gets their own admin link. Up to {maxCoManagers}.
                    </p>
                </form>
            )}

            {error && <p className="text-no text-sm">{error}</p>}
        </div>
    );
}
