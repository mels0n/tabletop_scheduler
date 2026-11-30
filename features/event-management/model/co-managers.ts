import { z } from "zod";

/**
 * Co-managers: people who manage one event alongside its original manager, each through their
 * own admin link (see ADR 0006). This module holds the rules and transport shapes; the
 * actions that use them live in `../server/co-managers.ts`.
 */

/** Most co-managers one event can have, not counting the original manager. */
export const MAX_CO_MANAGERS = 5;

/** Longest display name for a co-manager. */
export const CO_MANAGER_NAME_MAX_LENGTH = 40;

/** Display label chosen by whoever adds the co-manager: trimmed, 1 to 40 characters. */
export const coManagerNameSchema = z.string().trim().min(1).max(CO_MANAGER_NAME_MAX_LENGTH);

/** `Participant.id` of the player being promoted to co-manager. */
export const participantIdSchema = z.number().int().positive();

export { CO_MANAGER_LINK_PREFIX } from "@/shared/lib/co-manager-link";

/** A co-manager Telegram link token stays valid this long and works once. */
export const CO_MANAGER_LINK_TTL_MS = 15 * 60 * 1000;

/** Platforms a co-manager can link or unlink on their own row. */
export const coManagerPlatformSchema = z.enum(["telegram", "discord"]);
export type CoManagerPlatform = z.infer<typeof coManagerPlatformSchema>;

/** `EventCoManager.id` is a base62 token; accept the shape, never assume the length. */
export const coManagerIdSchema = z.string().regex(/^[A-Za-z0-9]{1,64}$/);

/** The columns a co-manager DTO is built from. Never selects `tokenHash`. */
export const coManagerSelect = {
    id: true,
    name: true,
    chatId: true,
    discordId: true,
    createdAt: true,
    lastUsedAt: true,
    addedById: true,
    participantId: true,
    participant: { select: { name: true } },
} as const;

export type CoManagerRow = {
    id: string;
    name: string;
    chatId: string | null;
    discordId: string | null;
    createdAt: Date;
    lastUsedAt: Date | null;
    /** The co-manager who added this one; null when the original manager did. */
    addedById: string | null;
    /** The player this co-manager was promoted from, if any and still on the event. */
    participantId?: number | null;
    participant?: { name: string } | null;
};

/** Manage page only: what the organizers' list shows. No hash and no platform IDs. */
export type CoManagerDto = {
    id: string;
    name: string;
    createdAt: Date;
    lastUsedAt: Date | null;
    hasTelegram: boolean;
    hasDiscord: boolean;
    /** Name of the co-manager who added this one; null when the original manager did. */
    addedByName: string | null;
    /** The viewer is the co-manager who added this one. */
    addedByViewer: boolean;
    /** Everyone this co-manager added, directly or through others. Removing them removes these too. */
    addedCount: number;
    /** The viewer may reissue this link: the owner, the holder, or someone who added them (transitively). */
    canReissue: boolean;
    /** The player this co-manager was promoted from; null when added by name or the player was removed. */
    participantId: number | null;
    participantName: string | null;
};

/** Who is looking: the original manager, or one co-manager. */
export type CoManagerViewer = { role: "owner" } | { role: "co-manager"; coManagerId: string };

type Tree = ReadonlyArray<{ id: string; addedById: string | null }>;

/**
 * Every co-manager `rootId` added, directly or through the people they added. Excludes the root.
 * Walks the rows already loaded for the event, so it works whether or not the database enforces
 * the self-referencing foreign key.
 */
export function descendantIds(rows: Tree, rootId: string): string[] {
    const found: string[] = [];
    const seen = new Set<string>([rootId]);
    let frontier = [rootId];
    while (frontier.length > 0) {
        const next = rows.filter((r) => r.addedById && frontier.includes(r.addedById) && !seen.has(r.id)).map((r) => r.id);
        next.forEach((id) => seen.add(id));
        found.push(...next);
        frontier = next;
    }
    return found;
}

/**
 * Whether the viewer may reissue `targetId`'s link: the owner always, a co-manager for their own
 * row or for anyone they added (transitively). A sibling or a person's own adder may not be
 * reissued by the person they added.
 */
export function canReissueCoManager(rows: Tree, viewer: CoManagerViewer, targetId: string): boolean {
    if (viewer.role === "owner") return true;
    return viewer.coManagerId === targetId || descendantIds(rows, viewer.coManagerId).includes(targetId);
}

export function toCoManagerDto(
    row: CoManagerRow,
    context: { rows?: ReadonlyArray<CoManagerRow>; viewer?: CoManagerViewer } = {}
): CoManagerDto {
    const rows = context.rows ?? [row];
    const viewer = context.viewer;
    return {
        id: row.id,
        name: row.name,
        createdAt: row.createdAt,
        lastUsedAt: row.lastUsedAt,
        hasTelegram: !!row.chatId,
        hasDiscord: !!row.discordId,
        addedByName: row.addedById ? (rows.find((r) => r.id === row.addedById)?.name ?? null) : null,
        addedByViewer: !!row.addedById && viewer?.role === "co-manager" && viewer.coManagerId === row.addedById,
        addedCount: descendantIds(rows, row.id).length,
        canReissue: viewer ? canReissueCoManager(rows, viewer, row.id) : false,
        participantId: row.participantId ?? null,
        participantName: row.participant?.name ?? null,
    };
}

/** The whole list for the manage page, each entry computed for `viewer`. */
export function toCoManagerDtos(rows: ReadonlyArray<CoManagerRow>, viewer: CoManagerViewer): CoManagerDto[] {
    return rows.map((row) => toCoManagerDto(row, { rows, viewer }));
}
