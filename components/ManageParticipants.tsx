"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import type { ManageParticipant } from "@/features/event-management/model/dto";
import { promoteParticipantToCoManager } from "@/features/event-management/server/co-managers";
import { CoManagerLinkNotice } from "@/components/CoManagerLinkNotice";

interface ManageParticipantsProps {
    slug: string;
    participants: ManageParticipant[];
    /** Players who are already co-managers: they get a badge instead of the action. */
    coManagerParticipantIds?: number[];
    /** The event already has the most co-managers it can have: the action is hidden. */
    coManagersAtCap?: boolean;
}

const actionClass =
    "px-2 py-1 text-xs text-parchment-2 hover:bg-surface-2 rounded-control border border-transparent hover:border-line-strong transition-colors disabled:opacity-50";

/** What the one-time link notice says about the player's linked accounts. */
function carryOverNote(res: { carriedOver: { telegram: boolean; discord: boolean }; skipped: ("telegram" | "discord")[] }): string {
    const carried = [res.carriedOver.telegram && "Telegram", res.carriedOver.discord && "Discord"].filter(Boolean);
    const parts: string[] = [];
    parts.push(
        carried.length > 0
            ? `Their verified ${carried.join(" and ")} carried over, so they can also get back in through it.`
            : "No verified Telegram or Discord was linked to this player, so nothing carried over.",
    );
    if (res.skipped.length > 0) {
        parts.push(`Their ${res.skipped.map((p) => (p === "telegram" ? "Telegram" : "Discord")).join(" and ")} is already linked to another co-manager, so it was left off.`);
    }
    return parts.join(" ");
}

export function ManageParticipants({ slug, participants, coManagerParticipantIds = [], coManagersAtCap = false }: ManageParticipantsProps) {
    const router = useRouter();
    const [isDeleting, setIsDeleting] = useState<number | null>(null);
    const [isPromoting, setIsPromoting] = useState<number | null>(null);
    const [issued, setIssued] = useState<{ name: string; link: string; note: string } | null>(null);
    const [message, setMessage] = useState<{ type: "success" | "error"; text: string } | null>(null);

    const handleDelete = async (participantId: number, participantName: string) => {
        if (!confirm(`Are you sure you want to remove ${participantName} and all their votes from this event?`)) {
            return;
        }

        setIsDeleting(participantId);
        setMessage(null);

        try {
            const response = await fetch(`/api/event/${slug}/participant/${participantId}`, {
                method: "DELETE",
            });

            if (!response.ok) {
                const data = await response.json();
                throw new Error(data.error || "Failed to remove participant");
            }

            setMessage({ type: "success", text: `${participantName} has been removed.` });
            router.refresh();

            // Clear success message after 3 seconds
            setTimeout(() => setMessage(null), 3000);
        } catch (error: any) {
            console.error("Failed to remove participant", error);
            setMessage({ type: "error", text: error.message || "Failed to remove participant." });
        } finally {
            setIsDeleting(null);
        }
    };

    const handlePromote = async (participantId: number, participantName: string) => {
        if (
            !confirm(
                `Make ${participantName} a co-manager? They get their own admin link and can manage this event, including finalizing, cancelling and deleting it. Their linked Telegram or Discord carries over when it is verified.`,
            )
        ) {
            return;
        }

        setIsPromoting(participantId);
        setMessage(null);
        try {
            const res = await promoteParticipantToCoManager(slug, participantId);
            if (res.success) {
                setIssued({ name: res.coManager.name, link: res.link, note: carryOverNote(res) });
                router.refresh();
            } else {
                setMessage({ type: "error", text: res.error });
            }
        } catch {
            setMessage({ type: "error", text: "Could not make that player a co-manager. Please try again." });
        } finally {
            setIsPromoting(null);
        }
    };

    if (participants.length === 0) {
        return null;
    }

    return (
        <div className="bg-surface p-6 rounded-card border border-line">
            <h3 className="text-lg font-semibold text-parchment-2 mb-4 flex items-center justify-between">
                <span>Manage Participants</span>
                <span className="bg-surface-2 text-parchment-2 px-2 py-1 rounded-[3px] text-xs">
                    {participants.length}
                </span>
            </h3>

            {message && (
                <div className={`mb-4 px-3 py-2 rounded-control text-sm ${message.type === 'success' ? 'bg-yes-bg text-yes border border-yes' : 'bg-no-bg text-no border border-no'}`}>
                    {message.text}
                </div>
            )}

            {issued && (
                <div className="mb-4">
                    <CoManagerLinkNotice name={issued.name} link={issued.link} note={issued.note} onDone={() => setIssued(null)} />
                </div>
            )}

            <ul className="space-y-3">
                {participants.map((p) => (
                    <li key={p.id} className="flex items-center justify-between gap-3 p-3 rounded-control bg-field border border-line">
                        <div className="flex items-center gap-3">
                            <div className="w-7 h-7 rounded-control bg-surface-2 flex items-center justify-center text-gold-bright font-bold text-xs">
                                {p.name.substring(0, 2).toUpperCase()}
                            </div>
                            <div>
                                <div className="font-medium text-parchment">
                                    {p.name}
                                    {p.telegramHandle && <span className="ml-2 text-xs text-gold-bright font-normal">{p.telegramHandle}</span>}
                                </div>
                            </div>
                        </div>

                        <div className="flex items-center gap-1 shrink-0">
                            {coManagerParticipantIds.includes(p.id) ? (
                                <span className="text-xs font-medium text-gold-bright bg-surface-2 px-2 py-0.5 rounded-[3px] border border-line-strong">
                                    Co-manager
                                </span>
                            ) : (
                                !coManagersAtCap && (
                                    <button
                                        onClick={() => handlePromote(p.id, p.name)}
                                        disabled={isPromoting === p.id}
                                        className={actionClass}
                                        title="Give this player their own admin link"
                                    >
                                        {isPromoting === p.id ? "Promoting..." : "Make co-manager"}
                                    </button>
                                )
                            )}
                            <button
                                onClick={() => handleDelete(p.id, p.name)}
                                disabled={isDeleting === p.id}
                                className="px-2 py-1 text-xs text-no hover:bg-no-bg rounded-control border border-transparent hover:border-no transition-colors disabled:opacity-50"
                                title="Remove participant and their votes"
                            >
                                {isDeleting === p.id ? "Removing..." : "Remove"}
                            </button>
                        </div>
                    </li>
                ))}
            </ul>
        </div>
    );
}
