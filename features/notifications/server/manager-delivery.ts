import { managerRecipients, type ManagerContacts } from "../model/manager-recipients";
import {
    sendDirectMessage,
    type DeliveryOutcome,
    type DeliveryResult,
    type DirectMessageOptions,
    type NotificationMessage,
} from "./deliver";

/** Best outcome across recipients: a sent beats a failure, which beats an opt-out, which beats a skip. */
function bestOutcome(outcomes: DeliveryOutcome[]): DeliveryOutcome {
    return (
        outcomes.find((o) => o.status === "sent") ??
        outcomes.find((o) => o.status === "failed") ??
        outcomes.find((o) => o.status === "skipped" && o.reason === "opted_out") ??
        outcomes[0] ?? { status: "skipped", reason: "not_linked" }
    );
}

/**
 * Sends one direct message to every manager of the event: the original manager and each
 * co-manager, de-duplicated by platform id (see `managerRecipients`), each respecting their own
 * DM opt-out. The platform fields merge the per-recipient outcomes, so `isDelivered` is true
 * when at least one manager received it.
 */
export async function sendDirectMessageToManagers(
    event: ManagerContacts,
    message: NotificationMessage,
    context?: Record<string, unknown>,
    options?: DirectMessageOptions
): Promise<DeliveryResult> {
    const targets = managerRecipients(event);
    // The original manager, when linked, is always first. Only the position is logged, never an id.
    const hasOwner = Boolean(event.managerChatId || event.managerDiscordId);
    const results = await Promise.all(
        targets.map((target, i) =>
            sendDirectMessage(target, message, { ...context, recipient: i, isOwner: hasOwner && i === 0 }, options)
        )
    );
    return {
        telegram: bestOutcome(results.map((r) => r.telegram)),
        discord: bestOutcome(results.map((r) => r.discord)),
    };
}
