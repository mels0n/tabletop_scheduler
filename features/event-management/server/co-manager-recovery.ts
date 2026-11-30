import "server-only";

import prisma from "@/shared/lib/prisma";
import Logger from "@/shared/lib/logger";
import { getBaseUrl } from "@/shared/lib/url";
import { escapeHtml } from "@/shared/lib/escape";
import { normalizeHandle } from "@/shared/lib/handle";
import { sendDirectMessage, isDelivered, type DeliveryOutcome } from "@/features/notifications";
import {
    ALL_PLATFORMS,
    assertManagerLinkCooldown,
    createManagerLoginLinks,
    type LoginPlatform,
} from "./recovery-tokens";

/**
 * Lost-link recovery for a co-manager (ADR 0006). NOT a "use server" file: the public entry
 * point is `recoverManagerLink`, which calls this after the owner path found no match.
 *
 * A co-manager who linked Telegram or Discord can ask for a login link by typing that
 * linked handle. Exactly like the owner flow, nothing is rotated: a 15-minute
 * login link is DMed to the matched platform only, so nobody can lock a co-manager out.
 */

const log = Logger.get("CoManagerRecovery");

export type CoManagerRecovery = { status: "sent"; message: string } | { status: "undelivered" };

const NOT_LINKED: DeliveryOutcome = { status: "skipped", reason: "not_linked" };

/**
 * Null when no co-manager of the event has a linked identity whose handle matches `handle`
 * (on `platform` when given), so the caller can fall through to its own error. Throws
 * `RateLimitError` inside the cooldown. At most one DM per call, to one co-manager.
 */
export async function recoverCoManagerLink(
    event: { id: number; slug: string; title: string },
    handle: string,
    platform?: LoginPlatform
): Promise<CoManagerRecovery | null> {
    const input = normalizeHandle(handle);
    if (!input) return null;

    const rows =
        (await prisma.eventCoManager.findMany({
            where: { eventId: event.id, OR: [{ chatId: { not: null } }, { discordId: { not: null } }] },
            select: { id: true, chatId: true, telegramHandle: true, discordId: true, discordUsername: true },
            orderBy: { createdAt: "asc" },
        })) ?? [];

    for (const row of rows) {
        // Never fall back to the other platform: its account may belong to someone else.
        const matched = ALL_PLATFORMS.filter(
            (p) =>
                (!platform || platform === p) &&
                !!(p === "telegram" ? row.chatId : row.discordId) &&
                normalizeHandle(p === "telegram" ? row.telegramHandle : row.discordUsername) === input
        );
        if (matched.length === 0) continue;

        const identity = {
            managerChatId: row.chatId,
            managerTelegram: row.telegramHandle,
            managerDiscordId: row.discordId,
            managerDiscordUsername: row.discordUsername,
        };
        await assertManagerLinkCooldown(identity, matched);
        // Same non-rotating flow as the owner: a 15-minute login link, never the admin token.
        // createManagerLoginLinks re-checks the shared cooldown race-free after creating.
        const links = await createManagerLoginLinks(identity, matched);
        const manageUrl = `${getBaseUrl()}/e/${event.slug}/manage`;

        const send = async (p: LoginPlatform): Promise<DeliveryOutcome> => {
            const res = await sendDirectMessage(
                p === "telegram"
                    ? { telegramChatId: row.chatId, discordUserId: null }
                    : { telegramChatId: null, discordUserId: row.discordId },
                {
                    html:
                        `🔐 <b>Manager login</b>\n\n` +
                        `Someone (hopefully you) asked for a login link for <b>${escapeHtml(event.title)}</b>.\n\n` +
                        `${links[p]}\n\n` +
                        `After logging in, manage the event here:\n${manageUrl}\n\n` +
                        `(Valid for 15 minutes. If you did not ask for this, you can ignore it.)`,
                },
                { slug: event.slug, purpose: "co-manager-recovery", platform: p },
                // The co-manager asked for this link, so a DM opt-out never blocks it.
                { respectOptOut: false }
            );
            return res[p];
        };

        const result = {
            telegram: matched.includes("telegram") ? await send("telegram") : NOT_LINKED,
            discord: matched.includes("discord") ? await send("discord") : NOT_LINKED,
        };
        if (!isDelivered(result)) {
            log.warn("Co-manager recovery DM was not delivered", { slug: event.slug });
            return { status: "undelivered" };
        }

        const where = ALL_PLATFORMS.filter((p) => result[p].status === "sent").map((p) =>
            p === "telegram" ? "Telegram" : "Discord"
        );
        log.info("Co-manager recovery DM sent", { slug: event.slug, platforms: where.join(" and ") });
        return { status: "sent", message: `Login link sent to your ${where.join(" and ")} DMs!` };
    }
    return null;
}
