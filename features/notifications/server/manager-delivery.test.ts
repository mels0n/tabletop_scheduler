import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

const { sendTelegramMessageResult, sendDiscordDM } = vi.hoisted(() => ({
    sendTelegramMessageResult: vi.fn(),
    sendDiscordDM: vi.fn(),
}));

vi.mock("@/features/telegram/lib/telegram-client", () => ({ sendTelegramMessageResult }));
vi.mock("@/features/integrations/discord/model/discord", () => ({ sendDiscordMessage: vi.fn(), sendDiscordDM }));
vi.mock("@/shared/lib/prisma");

import prisma from "@/shared/lib/prisma";
import { ownerCovered, sendDirectMessageToManagers } from "./manager-delivery";
import { isDelivered } from "./deliver";

const findPreference = prisma.dmPreference.findUnique as unknown as ReturnType<typeof vi.fn>;
const optedOut = (platform: "telegram" | "discord", id: string) => async ({ where }: { where: { platform_platformId: { platform: string; platformId: string } } }) =>
    where.platform_platformId.platform === platform && where.platform_platformId.platformId === id ? { dmOptOut: true } : null;

const message = { html: "<b>Quorum</b>" };

describe("sendDirectMessageToManagers", () => {
    beforeEach(() => {
        vi.resetAllMocks();
        vi.stubEnv("TELEGRAM_BOT_TOKEN", "tg-token");
        vi.stubEnv("DISCORD_BOT_TOKEN", "dc-token");
        findPreference.mockResolvedValue(null);
        sendTelegramMessageResult.mockResolvedValue({ ok: true, value: 1 });
        sendDiscordDM.mockResolvedValue({ id: "m1" });
    });
    afterEach(() => {
        vi.unstubAllEnvs();
    });

    it("messages the owner and every linked co-manager", async () => {
        const result = await sendDirectMessageToManagers(
            { managerChatId: "1", coManagers: [{ chatId: "2", discordId: null }, { chatId: null, discordId: "d3" }] },
            message,
        );

        expect(sendTelegramMessageResult.mock.calls.map((c) => c[0]).sort()).toEqual(["1", "2"]);
        expect(sendDiscordDM).toHaveBeenCalledTimes(1);
        expect(sendDiscordDM.mock.calls[0][0]).toBe("d3");
        expect(isDelivered(result)).toBe(true);
    });

    it("sends one message to an account shared by the owner and a co-manager", async () => {
        await sendDirectMessageToManagers(
            { managerChatId: "1", managerDiscordId: "d1", coManagers: [{ chatId: "1", discordId: "d1" }] },
            message,
        );

        expect(sendTelegramMessageResult).toHaveBeenCalledTimes(1);
        expect(sendDiscordDM).toHaveBeenCalledTimes(1);
    });

    it("respects each recipient's opt-out: an opted-out co-manager is skipped, the owner still gets it", async () => {
        findPreference.mockImplementation(optedOut("telegram", "2"));

        const result = await sendDirectMessageToManagers(
            { managerChatId: "1", coManagers: [{ chatId: "2", discordId: null }] },
            message,
        );

        expect(sendTelegramMessageResult.mock.calls.map((c) => c[0])).toEqual(["1"]);
        expect(result.telegram.status).toBe("sent");
    });

    it("is not delivered, and reports the opt-out, when every manager opted out", async () => {
        findPreference.mockResolvedValue({ dmOptOut: true });

        const result = await sendDirectMessageToManagers(
            { managerChatId: "1", coManagers: [{ chatId: "2", discordId: null }] },
            message,
        );

        expect(sendTelegramMessageResult).not.toHaveBeenCalled();
        expect(result.telegram).toEqual({ status: "skipped", reason: "opted_out" });
        expect(isDelivered(result)).toBe(false);
    });

    it("counts as delivered when one manager's send failed but another's landed", async () => {
        sendTelegramMessageResult
            .mockResolvedValueOnce({ ok: false, error: "blocked", status: 403 })
            .mockResolvedValueOnce({ ok: true, value: 9 });

        const result = await sendDirectMessageToManagers(
            { managerChatId: "1", coManagers: [{ chatId: "2", discordId: null }] },
            message,
        );

        expect(result.telegram.status).toBe("sent");
        expect(isDelivered(result)).toBe(true);
    });

    it("reports a failure when every send failed, so the caller retries later", async () => {
        sendTelegramMessageResult.mockResolvedValue({ ok: false, error: "blocked", status: 403 });

        const result = await sendDirectMessageToManagers({ managerChatId: "1", coManagers: [{ chatId: "2", discordId: null }] }, message);

        expect(result.telegram.status).toBe("failed");
        expect(isDelivered(result)).toBe(false);
    });

    it("sends nothing and is not delivered when nobody is linked", async () => {
        const result = await sendDirectMessageToManagers({ coManagers: [] }, message);

        expect(sendTelegramMessageResult).not.toHaveBeenCalled();
        expect(sendDiscordDM).not.toHaveBeenCalled();
        expect(isDelivered(result)).toBe(false);
        expect(result.telegram).toEqual({ status: "skipped", reason: "not_linked" });
    });

    describe("owner outcome", () => {
        const owner = { managerChatId: "1", coManagers: [{ chatId: "2", discordId: null }] };

        it("is delivered when the owner's message landed, and covers the flag", async () => {
            const result = await sendDirectMessageToManagers(owner, message);

            expect(result.ownerOutcome).toBe("delivered");
            expect(result.recipients.map((r) => [r.isOwner, r.target.telegramChatId])).toEqual([[true, "1"], [false, "2"]]);
            expect(ownerCovered(result)).toBe(true);
        });

        it("is failed, and does not cover the flag, when the owner's send failed but a co-manager's landed", async () => {
            sendTelegramMessageResult
                .mockResolvedValueOnce({ ok: false, error: "blocked", status: 403 })
                .mockResolvedValueOnce({ ok: true, value: 9 });

            const result = await sendDirectMessageToManagers(owner, message);

            expect(isDelivered(result)).toBe(true);
            expect(result.ownerOutcome).toBe("failed");
            expect(ownerCovered(result)).toBe(false);
        });

        it("is opted_out, and covers the flag, when the owner turned DMs off", async () => {
            findPreference.mockImplementation(optedOut("telegram", "1"));

            const result = await sendDirectMessageToManagers(owner, message);

            expect(result.ownerOutcome).toBe("opted_out");
            expect(ownerCovered(result)).toBe(true);
        });

        it("is unreachable when the owner has no platform, covered only if a co-manager got it", async () => {
            const noOwner = { coManagers: [{ chatId: "2", discordId: null }] };

            const delivered = await sendDirectMessageToManagers(noOwner, message);
            expect(delivered.ownerOutcome).toBe("unreachable");
            expect(delivered.recipients.map((r) => r.isOwner)).toEqual([false]);
            expect(ownerCovered(delivered)).toBe(true);

            sendTelegramMessageResult.mockResolvedValue({ ok: false, error: "blocked", status: 403 });
            const failed = await sendDirectMessageToManagers(noOwner, message);
            expect(ownerCovered(failed)).toBe(false);
        });

        it("is failed, not covered, when the bot is not configured for the owner's platform", async () => {
            vi.stubEnv("TELEGRAM_BOT_TOKEN", "");

            const result = await sendDirectMessageToManagers(owner, message);

            expect(result.ownerOutcome).toBe("failed");
            expect(ownerCovered(result)).toBe(false);
        });
    });
});
