import "server-only";

import { timingSafeEqual } from "node:crypto";
import { cookies, headers } from "next/headers";
import prisma from "@/shared/lib/prisma";
import { hashToken } from "@/shared/lib/token";
import { readIdentity } from "@/shared/lib/session";
import { ForbiddenError } from "@/shared/errors";
import Logger from "@/shared/lib/logger";

const log = Logger.get("AdminAuth");

const HASH_FORMAT = /^[0-9a-f]{64}$/;

/** A stored admin token that is not a SHA-256 hex digest is a pre-hashing plaintext row. */
function isLegacyPlaintext(stored: string): boolean {
    return !HASH_FORMAT.test(stored);
}

function safeEqual(a: string, b: string): boolean {
    const x = Buffer.from(a, "utf8");
    const y = Buffer.from(b, "utf8");
    return x.length === y.length && timingSafeEqual(x, y);
}

/**
 * True when `token` is the raw admin token for the stored value. A stored SHA-256 hash matches
 * only the raw token that hashes to it; the hash itself is never accepted as a token. A stored
 * value that is not a hash is a legacy plaintext row from before hashing and matches the token
 * as written, so a deploy never invalidates an existing admin link. Callers upgrade such a row
 * with `upgradeLegacyAdminToken` after a successful match.
 */
export function isAdminToken(token: string, stored: string | null | undefined): boolean {
    if (!token || !stored) return false;
    return isLegacyPlaintext(stored) ? safeEqual(token, stored) : safeEqual(hashToken(token), stored);
}

/**
 * Rewrites a legacy plaintext `adminToken` row as its hash. Call only after `isAdminToken`
 * matched. Best effort: a failure is logged and never blocks the request, and the row is
 * simply upgraded on the next successful use.
 */
export async function upgradeLegacyAdminToken(slug: string, token: string, stored: string | null | undefined): Promise<void> {
    if (!stored || !isLegacyPlaintext(stored)) return;
    try {
        await prisma.event.update({ where: { slug }, data: { adminToken: hashToken(token) } });
    } catch (e) {
        log.warn("Could not upgrade legacy admin token", { slug, error: (e as Error).message });
    }
}

const BEARER = /^Bearer\s+(\S+)\s*$/i;

/**
 * The raw admin token an integration sent in a request header, if any:
 * `Authorization: Bearer <token>` or, failing that, `x-admin-token: <token>`.
 * Read through `next/headers` like the cookie, so every route handler and server action
 * that calls `verifyEventAdmin` accepts it with no change of its own.
 */
async function readAdminTokenHeader(): Promise<string | undefined> {
    const headerStore = await headers();
    const bearer = headerStore.get("authorization")?.match(BEARER)?.[1];
    if (bearer) return bearer;
    return headerStore.get("x-admin-token")?.trim() || undefined;
}

/** What a request that passed the admin check is: the original manager, or a co-manager. */
export type AdminAccess = { role: "owner" } | { role: "co-manager"; coManagerId: string };

/**
 * The co-manager of event `eventId` whose admin link token is `token`, or null. Looked up by the
 * token's hash (the column is unique) and scoped to the event, so another event's co-manager
 * token never matches. A revoked co-manager has no row, so its token matches nothing.
 */
export async function findCoManagerByToken(eventId: number, token: string): Promise<{ id: string } | null> {
    if (!token) return null;
    const row = await prisma.eventCoManager.findFirst({
        where: { eventId, tokenHash: hashToken(token) },
        select: { id: true },
    });
    return row ? { id: row.id } : null;
}

/**
 * Resolves how the current request may manage the event `slug`, or false. Owner if any of:
 * - the `tabletop_admin_<slug>` cookie holds the raw token whose hash is `adminToken` (or, for a
 *   legacy plaintext row, the token itself, which is then upgraded to its hash),
 * - an `Authorization: Bearer <token>` or `x-admin-token: <token>` header holds that raw token,
 *   checked exactly like the cookie (same hash compare, same legacy upgrade; the stored hash
 *   itself is never accepted), so integrations can call admin routes without a browser, or
 * - a signed identity cookie (see `shared/lib/session.ts`) matches the event's manager.
 * Failing those, co-manager if the same cookie or header token hashes to one of THIS event's
 * `EventCoManager` rows, or a signed identity matches a co-manager row's chat or Discord id.
 * The owner checks run first and are unchanged. Unsigned identity cookies are ignored. A token
 * is scoped to its own event: another event's token never matches.
 */
export async function resolveEventAccess(slug: string): Promise<AdminAccess | false> {
    const cookieStore = await cookies();
    const cookieToken = cookieStore.get(`tabletop_admin_${slug}`)?.value;
    const headerToken = await readAdminTokenHeader();
    const { chatId, discordId } = readIdentity(cookieStore);

    if (!cookieToken && !headerToken && !chatId && !discordId) return false;

    const event = await prisma.event.findUnique({
        where: { slug },
        select: { id: true, adminToken: true, managerChatId: true, managerDiscordId: true },
    });
    if (!event) return false;

    for (const token of [cookieToken, headerToken]) {
        if (token && isAdminToken(token, event.adminToken)) {
            await upgradeLegacyAdminToken(slug, token, event.adminToken);
            return { role: "owner" };
        }
    }
    if (chatId && event.managerChatId === chatId) return { role: "owner" };
    if (discordId && event.managerDiscordId === discordId) return { role: "owner" };

    for (const token of [cookieToken, headerToken]) {
        const coManager = token ? await findCoManagerByToken(event.id, token) : null;
        if (coManager) return { role: "co-manager", coManagerId: coManager.id };
    }
    const identities = [
        ...(chatId ? [{ chatId }] : []),
        ...(discordId ? [{ discordId }] : []),
    ];
    if (identities.length > 0) {
        const coManager = await prisma.eventCoManager.findFirst({
            where: { eventId: event.id, OR: identities },
            orderBy: { createdAt: "asc" },
            select: { id: true },
        });
        if (coManager) return { role: "co-manager", coManagerId: coManager.id };
    }
    return false;
}

/**
 * Whether the current request may manage the event `slug`, as the owner or a co-manager (see
 * `resolveEventAccess`). Use `resolveEventAccess` or `requireEventOwner` when the role matters.
 */
export async function verifyEventAdmin(slug: string): Promise<boolean> {
    return (await resolveEventAccess(slug)) !== false;
}

/** Throws `ForbiddenError` unless the current request is an admin of `slug`. */
export async function requireEventAdmin(slug: string): Promise<void> {
    if (!(await verifyEventAdmin(slug))) {
        throw new ForbiddenError();
    }
}

/** Whether the current request is the event's original manager (never true for a co-manager). */
export async function verifyEventOwner(slug: string): Promise<boolean> {
    const access = await resolveEventAccess(slug);
    return access !== false && access.role === "owner";
}

/**
 * Throws `ForbiddenError` unless the current request is the event's original manager.
 * For everything that rotates or reveals the owner's credentials or changes the owner's
 * linked identity: a co-manager must never be able to touch those.
 */
export async function requireEventOwner(slug: string): Promise<void> {
    if (!(await verifyEventOwner(slug))) {
        throw new ForbiddenError();
    }
}
