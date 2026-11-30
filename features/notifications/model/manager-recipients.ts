import type { UserTargets } from "../server/deliver";

/**
 * The manager contact fields of an event, as loaded by a query that selects
 * `managerChatId`, `managerDiscordId` and `coManagers: { select: { chatId, discordId } }`.
 */
export interface ManagerContacts {
    managerChatId?: string | null;
    managerDiscordId?: string | null;
    coManagers?: ReadonlyArray<{ chatId?: string | null; discordId?: string | null }> | null;
}

/**
 * Everyone who gets a manager DM for an event: the original manager first, then each
 * co-manager, one `UserTargets` each (ADR 0006). Per platform, an id appears once: a Telegram chat
 * or Discord account shared between the owner and a co-manager, or between two co-managers,
 * is messaged once. A recipient left with no platform is dropped. Opt-outs are applied later,
 * per platform id, by `sendDirectMessage`.
 */
export function managerRecipients(event: ManagerContacts): UserTargets[] {
    const candidates: UserTargets[] = [
        { telegramChatId: event.managerChatId ?? null, discordUserId: event.managerDiscordId ?? null },
        ...(event.coManagers ?? []).map((cm) => ({
            telegramChatId: cm.chatId ?? null,
            discordUserId: cm.discordId ?? null,
        })),
    ];

    const seenTelegram = new Set<string>();
    const seenDiscord = new Set<string>();
    const recipients: UserTargets[] = [];
    for (const c of candidates) {
        const telegramChatId = c.telegramChatId && !seenTelegram.has(c.telegramChatId) ? c.telegramChatId : null;
        const discordUserId = c.discordUserId && !seenDiscord.has(c.discordUserId) ? c.discordUserId : null;
        if (telegramChatId) seenTelegram.add(telegramChatId);
        if (discordUserId) seenDiscord.add(discordUserId);
        if (telegramChatId || discordUserId) recipients.push({ telegramChatId, discordUserId });
    }
    return recipients;
}
