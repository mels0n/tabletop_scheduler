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

/** Telegram deep-link payload prefix (`t.me/<bot>?start=cml_<token>`) that links a co-manager's Telegram. */
export const CO_MANAGER_LINK_PREFIX = "cml_";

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
} as const;

export type CoManagerRow = {
    id: string;
    name: string;
    chatId: string | null;
    discordId: string | null;
    createdAt: Date;
    lastUsedAt: Date | null;
};

/** Manage page only: what the organizers' list shows. No hash and no platform IDs. */
export type CoManagerDto = {
    id: string;
    name: string;
    createdAt: Date;
    lastUsedAt: Date | null;
    hasTelegram: boolean;
    hasDiscord: boolean;
};

export function toCoManagerDto(row: CoManagerRow): CoManagerDto {
    return {
        id: row.id,
        name: row.name,
        createdAt: row.createdAt,
        lastUsedAt: row.lastUsedAt,
        hasTelegram: !!row.chatId,
        hasDiscord: !!row.discordId,
    };
}
