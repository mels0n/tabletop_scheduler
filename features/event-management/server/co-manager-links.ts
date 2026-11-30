import "server-only";

import prisma from "@/shared/lib/prisma";
import Logger from "@/shared/lib/logger";
import { normalizeHandle } from "@/shared/lib/handle";
import { isUniqueViolation } from "@/shared/errors";
import { resolveEventAccess } from "@/features/auth/server/verify";

/**
 * Identity linking for co-managers (ADR 0006). Deliberately NOT a "use server" file: callers are
 * route handlers that have already proved the platform identity (Discord OAuth) and decide when
 * to call. Everything here writes only the caller's own `EventCoManager` row, never the event.
 */

const log = Logger.get("CoManagerLinks");

/**
 * Links a Discord account to the co-manager row of the signed-in co-manager of `slug`. Does
 * nothing unless the request passes the admin check AS a co-manager, so the owner and strangers
 * are ignored, and an owner-only slot (`managerDiscordId`) is never written. A Discord account
 * already linked to another co-manager of the same event is refused, so one identity always
 * resolves to one row. Returns whether the row was written.
 */
export async function linkCoManagerDiscord(slug: string, user: { id: string; username: string }): Promise<boolean> {
    const access = await resolveEventAccess(slug);
    if (!access || access.role !== "co-manager") return false;

    const event = await prisma.event.findUnique({ where: { slug }, select: { id: true } });
    if (!event) return false;

    const taken = await prisma.eventCoManager.findFirst({
        where: { eventId: event.id, discordId: user.id, NOT: { id: access.coManagerId } },
        select: { id: true },
    });
    if (taken) {
        log.warn("Refused Discord link: account already linked to another co-manager", { slug });
        return false;
    }

    let count: number;
    try {
        ({ count } = await prisma.eventCoManager.updateMany({
            where: { id: access.coManagerId, eventId: event.id },
            data: {
                discordId: user.id,
                // Discord usernames are case-sensitive and arrive '@'-less via OAuth; keep case.
                discordUsername: normalizeHandle(user.username, { lowercase: false }),
            },
        }));
    } catch (e) {
        // Lost a race with another co-manager linking the same account: same result as `taken`.
        if (!isUniqueViolation(e)) throw e;
        log.warn("Refused Discord link: account already linked to another co-manager", { slug });
        return false;
    }
    if (count !== 1) return false;
    log.info("Co-manager linked Discord account", { slug });
    return true;
}
