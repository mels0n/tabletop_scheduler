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
 * DM opt-out. The result merges the per-recipient outcomes, so `isDelivered` is true when at
 * least one manager received it; a retry-until-delivered flag therefore settles on the first
 * manager who got it, exactly as it did with a single manager.
 */
export async function sendDirectMessageToManagers(
    event: ManagerContacts,
    message: NotificationMessage,
    context?: Record<string, unknown>,
    options?: DirectMessageOptions
): Promise<DeliveryResult> {
    const results = await Promise.all(
        managerRecipients(event).map((target) => sendDirectMessage(target, message, context, options))
    );
    return {
        telegram: bestOutcome(results.map((r) => r.telegram)),
        discord: bestOutcome(results.map((r) => r.discord)),
    };
}
