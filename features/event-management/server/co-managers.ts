"use server";

import { cookies } from "next/headers";
import prisma from "@/shared/lib/prisma";
import Logger from "@/shared/lib/logger";
import { getBaseUrl } from "@/shared/lib/url";
import { hashToken, newToken } from "@/shared/lib/token";
import { slugParam } from "@/shared/lib/action-params";
import { AppError, ConflictError, ForbiddenError, NotFoundError, ValidationError } from "@/shared/errors";
import { resolveEventAccess } from "@/features/auth/server/verify";
import { generateCoManagerLinkToken } from "./recovery-tokens";
import {
    MAX_CO_MANAGERS,
    coManagerPlatformSchema,
    coManagerIdSchema,
    coManagerNameSchema,
    coManagerSelect,
    toCoManagerDto,
    type CoManagerDto,
} from "../model/co-managers";

/**
 * Server actions for co-managers (ADR 0006). Every export is a public endpoint, so each one
 * checks admin rights first and scopes every co-manager lookup to the event in the URL.
 * Any manager, owner or co-manager, may add, reissue and remove. Nobody can remove or
 * replace the original manager here: the owner has no row, and the owner's own link and
 * identity are only reachable through the owner-only actions.
 *
 * The raw link is returned once, by the action that minted it. Only its hash is stored.
 */

const log = Logger.get("CoManagerActions");

type ActionFailure = { success?: undefined; error: string; code?: string };
export type CoManagerLinkResult =
    | { success: true; coManager: CoManagerDto; link: string; error?: undefined }
    | ActionFailure;
export type CoManagerLinkTokenResult = { success: true; token: string; error?: undefined } | ActionFailure;
export type UnlinkCoManagerResult = { success: true; error?: undefined } | ActionFailure;
export type RemoveCoManagerResult = { success: true; removedSelf: boolean; error?: undefined } | ActionFailure;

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
 * Adds a co-manager and returns their admin link, once. Any manager may call it. The cap is
 * enforced after the insert as well as before it, so two concurrent adds cannot both slip in
 * past the limit: the one that pushes the count over removes its own row and fails.
 */
export async function addCoManager(slug: string, name: string): Promise<CoManagerLinkResult> {
    try {
        parseSlug(slug);
        const parsedName = coManagerNameSchema.safeParse(name);
        if (!parsedName.success) throw new ValidationError("Enter a name of 1 to 40 characters.");
        await requireAccess(slug);

        const event = await prisma.event.findUnique({ where: { slug }, select: { id: true } });
        if (!event) throw new NotFoundError("Event not found");
        if ((await prisma.eventCoManager.count({ where: { eventId: event.id } })) >= MAX_CO_MANAGERS) {
            throw new ConflictError(capMessage);
        }

        const rawToken = newToken();
        const row = await prisma.eventCoManager.create({
            data: { id: newToken(), eventId: event.id, name: parsedName.data, tokenHash: hashToken(rawToken) },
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
 * working at once, and their linked Telegram and Discord identities are disconnected. Any manager may call it; the id must belong to this event.
 */
export async function reissueCoManagerLink(slug: string, coManagerId: string): Promise<CoManagerLinkResult> {
    try {
        parseSlug(slug);
        parseCoManagerId(coManagerId);
        await requireAccess(slug);

        const event = await prisma.event.findUnique({ where: { slug }, select: { id: true } });
        if (!event) throw new NotFoundError("Event not found");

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

        log.info("Co-manager link reissued", { slug });
        return { success: true, coManager: toCoManagerDto(row), link: linkFor(slug, rawToken) };
    } catch (e) {
        return toActionError(e, "Could not reissue the link. Please try again.");
    }
}

/**
 * Removes a co-manager, which revokes their link and any linked identity at once. Any manager
 * may remove any co-manager, themselves included; the owner has no row and cannot be removed.
 * A co-manager who removes themselves also loses their admin cookie.
 */
export async function removeCoManager(slug: string, coManagerId: string): Promise<RemoveCoManagerResult> {
    try {
        parseSlug(slug);
        parseCoManagerId(coManagerId);
        const access = await requireAccess(slug);

        const event = await prisma.event.findUnique({ where: { slug }, select: { id: true } });
        if (!event) throw new NotFoundError("Event not found");

        const { count } = await prisma.eventCoManager.deleteMany({ where: { id: coManagerId, eventId: event.id } });
        if (count !== 1) throw new NotFoundError("Co-manager not found");

        const removedSelf = access.role === "co-manager" && access.coManagerId === coManagerId;
        if (removedSelf) {
            (await cookies()).delete(`tabletop_admin_${slug}`);
        }

        log.info("Co-manager removed", { slug, removedSelf });
        return { success: true, removedSelf };
    } catch (e) {
        return toActionError(e, "Could not remove the co-manager. Please try again.");
    }
}

/**
 * Co-manager only: mints the single-use token for `t.me/<bot>?start=cml_<token>`, which links
 * the caller's own Telegram account to their own co-manager row. The owner has no row and uses
 * `startTelegramRecovery` instead.
 */
export async function startCoManagerTelegramLink(slug: string): Promise<CoManagerLinkTokenResult> {
    try {
        parseSlug(slug);
        return { success: true, token: await generateCoManagerLinkToken(slug) };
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
