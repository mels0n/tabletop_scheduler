import { managerRecipients, type ManagerContacts } from "../model/manager-recipients";
import {
    isDelivered,
    sendDirectMessage,
    type DeliveryOutcome,
    type DeliveryResult,
    type DirectMessageOptions,
    type NotificationMessage,
    type UserTargets,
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
 * What happened to the ORIGINAL manager's message, apart from the co-managers':
 * - `delivered`: it reached them on some platform.
 * - `opted_out`: every linked platform is opted out, so there is nothing to send and nothing to retry.
 * - `failed`: a send failed, or the bot cannot send there (not configured). A retry may succeed.
 * - `unreachable`: the owner has no Telegram chat and no Discord account linked at all.
 */
export type OwnerOutcome = "delivered" | "opted_out" | "failed" | "unreachable";

export interface ManagerRecipientResult {
    target: UserTargets;
    isOwner: boolean;
    result: DeliveryResult;
}

/** Per-platform best outcome across recipients, plus each recipient's own result and the owner's outcome. */
export interface ManagerDeliveryResult extends DeliveryResult {
    recipients: ManagerRecipientResult[];
    ownerOutcome: OwnerOutcome;
}

function ownerOutcomeOf(result: DeliveryResult | null): OwnerOutcome {
    if (!result) return "unreachable";
    if (isDelivered(result)) return "delivered";
    const linked = [result.telegram, result.discord].filter((o) => !(o.status === "skipped" && o.reason === "not_linked"));
    if (linked.length === 0) return "unreachable";
    if (linked.every((o) => o.status === "skipped" && o.reason === "opted_out")) return "opted_out";
    return "failed";
}

/**
 * Sends one direct message to every manager of the event: the original manager and each
 * co-manager, de-duplicated by platform id (see `managerRecipients`), each respecting their own
 * DM opt-out. The platform fields merge the per-recipient outcomes, so `isDelivered` is true
 * when at least one manager received it. A flag that must reach the ORIGINAL manager uses
 * `ownerOutcome` (or `ownerCovered`) instead, so a co-manager's DM never stands in for it.
 */
export async function sendDirectMessageToManagers(
    event: ManagerContacts,
    message: NotificationMessage,
    context?: Record<string, unknown>,
    options?: DirectMessageOptions
): Promise<ManagerDeliveryResult> {
    const targets = managerRecipients(event);
    // The owner is always the first recipient when they have any platform id at all.
    const ownerFirst = !!(event.managerChatId || event.managerDiscordId);
    const results = await Promise.all(targets.map((target) => sendDirectMessage(target, message, context, options)));
    const recipients = targets.map((target, i) => ({ target, isOwner: ownerFirst && i === 0, result: results[i] }));
    return {
        telegram: bestOutcome(results.map((r) => r.telegram)),
        discord: bestOutcome(results.map((r) => r.discord)),
        recipients,
        ownerOutcome: ownerOutcomeOf(ownerFirst ? results[0] : null),
    };
}

/**
 * Whether a retry-until-delivered flag may settle. True when the original manager got the
 * message, or opted out of it, or has no reachable platform at all and at least one co-manager
 * got it. False when the owner's send failed, even if a co-manager's landed: the owner must
 * still be told, so a later vote retries.
 */
export function ownerCovered(result: ManagerDeliveryResult): boolean {
    switch (result.ownerOutcome) {
        case "delivered":
        case "opted_out":
            return true;
        case "unreachable":
            return isDelivered(result);
        case "failed":
            return false;
    }
}
