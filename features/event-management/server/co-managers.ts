"use server";

import { cookies } from "next/headers";
import prisma from "@/shared/lib/prisma";
import Logger from "@/shared/lib/logger";
import { getBaseUrl } from "@/shared/lib/url";
import { hashToken, newToken } from "@/shared/lib/token";
import { slugParam } from "@/shared/lib/action-params";
import { AppError, ConflictError, ForbiddenError, NotFoundError, ValidationError } from "@/shared/errors";
import { getServerConfig } from "@/shared/config/server";
import { CO_MANAGER_LINK_PREFIX } from "@/shared/lib/co-manager-link";
import { resolveEventAccess } from "@/features/auth/server/verify";
import { setAdminCookie } from "@/features/auth/server/actions";
import { generateCoManagerLinkToken } from "./recovery-tokens";
import {
    MAX_CO_MANAGERS,
    coManagerPlatformSchema,
    coManagerIdSchema,
    coManagerNameSchema,
    canReissueCoManager,
    coManagerSelect,
    descendantIds,
    toCoManagerDto,
    type CoManagerDto,
} from "../model/co-managers";

/**
 * Server actions for co-managers (ADR 0006). Every export is a public endpoint, so each one
 * checks admin rights first and scopes every co-manager lookup to the event in the URL.
 * Any manager, owner or co-manager, may add and remove. Each row records who added it
 * (`addedById`, null for the owner), and removing a co-manager removes everyone they added, so a
 * co-manager's access cannot outlive the person who vouched for them. Reissuing a link is
 * narrower: the owner, the row's own holder, or whoever added them (transitively). Nobody can
 * remove or replace the original manager here: the owner has no row, and the owner's own link
 * and identity are only reachable through the owner-only actions.
 *
 * The raw link is returned once, by the action that minted it. Only its hash is stored.
 */

const log = Logger.get("CoManagerActions");

type ActionFailure = { success?: undefined; error: string; code?: string };
export type CoManagerLinkResult =
    | { success: true; coManager: CoManagerDto; link: string; reissuedSelf?: boolean; error?: undefined }
    | ActionFailure;
export type CoManagerTelegramLinkResult = { success: true; link: string; error?: undefined } | ActionFailure;
export type UnlinkCoManagerResult = { success: true; error?: undefined } | ActionFailure;
export type RemoveCoManagerResult =
    | { success: true; removedSelf: boolean; removedCount: number; error?: undefined }
    | ActionFailure;

/** Serialises expected errors for the client; anything else is logged and made generic. */
function toActionError(e: unknown, fallback: string): ActionFailure {
    if (e instanceof AppError && e.status < 500) return { error: e.message, code: e.code };
    log.error(fallback, e as Error);
    return { error: fallback };
}

function parseSlug(slug: unknown): string {
    const parsed = slugParam.safeParse(slug);
    if (!parsed.success) throw new ValidationError();
    return parsed.data;
}

function parseCoManagerId(id: unknown): string {
    const parsed = coManagerIdSchema.safeParse(id);
    if (!parsed.success) throw new ValidationError();
    return parsed.data;
}

/** The caller's access to `slug`, or `ForbiddenError`. */
async function requireAccess(slug: string) {
    const access = await resolveEventAccess(slug);
    if (!access) throw new ForbiddenError();
    return access;
}

function linkFor(slug: string, rawToken: string): string {
    return `${getBaseUrl()}/api/event/${slug}/auth?token=${rawToken}`;
}

const capMessage = `An event can have at most ${MAX_CO_MANAGERS} co-managers. Remove one to add another.`;

/**
 * Adds a co-manager and returns their admin link, once. Any manager may call it, and the row
 * records who did. The cap is enforced after the insert as well as before it: an add that sees
 * the count over the limit removes its own row and fails. Two concurrent adds at the edge can
 * therefore both fail; the caller just retries.
 */
export async function addCoManager(slug: string, name: string): Promise<CoManagerLinkResult> {
    try {
        parseSlug(slug);
        const parsedName = coManagerNameSchema.safeParse(name);
        if (!parsedName.success) throw new ValidationError("Enter a name of 1 to 40 characters.");
        const access = await requireAccess(slug);

        const event = await prisma.event.findUnique({ where: { slug }, select: { id: true } });
        if (!event) throw new NotFoundError("Event not found");
        if ((await prisma.eventCoManager.count({ where: { eventId: event.id } })) >= MAX_CO_MANAGERS) {
            throw new ConflictError(capMessage);
        }

        const rawToken = newToken();
        const row = await prisma.eventCoManager.create({
            data: {
                id: newToken(),
                eventId: event.id,
                name: parsedName.data,
                tokenHash: hashToken(rawToken),
                // Null = added by the original manager; otherwise the co-manager who did.
                addedById: access.role === "co-manager" ? access.coManagerId : null,
            },
            select: coManagerSelect,
        });
        if ((await prisma.eventCoManager.count({ where: { eventId: event.id } })) > MAX_CO_MANAGERS) {
            await prisma.eventCoManager.deleteMany({ where: { id: row.id } });
            throw new ConflictError(capMessage);
        }

        log.info("Co-manager added", { slug });
        return { success: true, coManager: toCoManagerDto(row), link: linkFor(slug, rawToken) };
    } catch (e) {
        return toActionError(e, "Could not add the co-manager. Please try again.");
    }
}

/**
 * Rotates one co-manager's link token and returns the new link, once. The old link stops
 * working at once, and their linked Telegram and Discord identities are disconnected. Allowed
 * for the owner, for the co-manager themselves, and for whoever added them (transitively); any
 * other manager gets a forbidden error. The id must belong to this event. When the caller
 * reissues their own row, the new token is set as their admin cookie so they stay signed in.
 */
export async function reissueCoManagerLink(slug: string, coManagerId: string): Promise<CoManagerLinkResult> {
    try {
        parseSlug(slug);
        parseCoManagerId(coManagerId);
        const access = await requireAccess(slug);

        const event = await prisma.event.findUnique({ where: { slug }, select: { id: true } });
        if (!event) throw new NotFoundError("Event not found");

        const rows = (await prisma.eventCoManager.findMany({
            where: { eventId: event.id },
            select: { id: true, addedById: true },
        })) as { id: string; addedById: string | null }[];
        if (!rows.some((r) => r.id === coManagerId)) throw new NotFoundError("Co-manager not found");
        if (!canReissueCoManager(rows, access, coManagerId)) {
            throw new ForbiddenError("Only the original manager, this co-manager or the person who added them can reissue this link.");
        }

        const rawToken = newToken();
        const { count } = await prisma.eventCoManager.updateMany({
            where: { id: coManagerId, eventId: event.id },
            // Reissue is a revocation: the old link AND every linked identity or pending link
            // token stop granting access, so a stale chat cookie cannot outlive it.
            data: {
                tokenHash: hashToken(rawToken),
                chatId: null,
                telegramHandle: null,
                discordId: null,
                discordUsername: null,
                linkToken: null,
                linkTokenExpires: null,
            },
        });
        if (count !== 1) throw new NotFoundError("Co-manager not found");

        const row = await prisma.eventCoManager.findFirst({
            where: { id: coManagerId, eventId: event.id },
            select: coManagerSelect,
        });
        if (!row) throw new NotFoundError("Co-manager not found");

        // The caller's own cookie held the old token; swap it so the reissue does not sign them out.
        const reissuedSelf = access.role === "co-manager" && access.coManagerId === coManagerId;
        if (reissuedSelf) await setAdminCookie(slug, rawToken);

        log.info("Co-manager link reissued", { slug, reissuedSelf });
        return { success: true, coManager: toCoManagerDto(row), link: linkFor(slug, rawToken), reissuedSelf };
    } catch (e) {
        return toActionError(e, "Could not reissue the link. Please try again.");
    }
}

/**
 * Removes a co-manager and everyone they added, directly or through others, which revokes
 * their links and any linked identities at once. Any manager may remove any co-manager,
 * themselves included; the owner has no row and cannot be removed. A caller whose own row is
 * among the removed loses their admin cookie. The descendants are deleted explicitly in the
 * same statement, so this holds even where the database does not enforce the self-referencing
 * foreign key (which also cascades).
 */
export async function removeCoManager(slug: string, coManagerId: string): Promise<RemoveCoManagerResult> {
    try {
        parseSlug(slug);
        parseCoManagerId(coManagerId);
        const access = await requireAccess(slug);

        const event = await prisma.event.findUnique({ where: { slug }, select: { id: true } });
        if (!event) throw new NotFoundError("Event not found");

        const rows = (await prisma.eventCoManager.findMany({
            where: { eventId: event.id },
            select: { id: true, addedById: true },
        })) as { id: string; addedById: string | null }[];
        if (!rows.some((r) => r.id === coManagerId)) throw new NotFoundError("Co-manager not found");

        const ids = [coManagerId, ...descendantIds(rows, coManagerId)];
        const { count } = await prisma.eventCoManager.deleteMany({ where: { id: { in: ids }, eventId: event.id } });
        if (count < 1) throw new NotFoundError("Co-manager not found");

        const removedSelf = access.role === "co-manager" && ids.includes(access.coManagerId);
        if (removedSelf) {
            (await cookies()).delete(`tabletop_admin_${slug}`);
        }

        // Not `count`: the FK cascade may delete a descendant before the statement reaches it.
        log.info("Co-manager removed", { slug, removedSelf, removedCount: ids.length });
        return { success: true, removedSelf, removedCount: ids.length };
    } catch (e) {
        return toActionError(e, "Could not remove the co-manager. Please try again.");
    }
}

/**
 * Co-manager only: mints a 15-minute token and returns the full `t.me/<bot>?start=cml_<token>`
 * deep link, which links the caller's own Telegram account to their own co-manager row. The
 * owner has no row and uses `startTelegramRecovery` instead.
 */
export async function startCoManagerTelegramLink(slug: string): Promise<CoManagerTelegramLinkResult> {
    try {
        parseSlug(slug);
        const token = await generateCoManagerLinkToken(slug);
        const { getBotUsername } = await import("@/features/telegram");
        const bot = (await getBotUsername(getServerConfig().telegram.token)) || "TabletopSchedulerBot";
        return { success: true, link: `https://t.me/${bot}?start=${CO_MANAGER_LINK_PREFIX}${token}` };
    } catch (e) {
        return toActionError(e, "Could not start linking. Please try again.");
    }
}

/**
 * Co-manager only: clears the caller's own linked Telegram or Discord identity from their own
 * row. Nobody can unlink anyone else here, and the owner's identity is never reachable. The row,
 * and the admin link, stay: only the identity-based access and the DMs stop.
 */
export async function unlinkCoManagerPlatform(slug: string, platform: string): Promise<UnlinkCoManagerResult> {
    try {
        parseSlug(slug);
        const parsedPlatform = coManagerPlatformSchema.safeParse(platform);
        if (!parsedPlatform.success) throw new ValidationError();
        const access = await requireAccess(slug);
        if (access.role !== "co-manager") throw new ForbiddenError();

        const event = await prisma.event.findUnique({ where: { slug }, select: { id: true } });
        if (!event) throw new NotFoundError("Event not found");

        const { count } = await prisma.eventCoManager.updateMany({
            where: { id: access.coManagerId, eventId: event.id },
            data:
                parsedPlatform.data === "telegram"
                    ? { chatId: null, telegramHandle: null, linkToken: null, linkTokenExpires: null }
                    : { discordId: null, discordUsername: null },
        });
        if (count !== 1) throw new NotFoundError("Co-manager not found");

        log.info("Co-manager unlinked a platform", { slug, platform: parsedPlatform.data });
        return { success: true };
    } catch (e) {
        return toActionError(e, "Could not unlink. Please try again.");
    }
}
