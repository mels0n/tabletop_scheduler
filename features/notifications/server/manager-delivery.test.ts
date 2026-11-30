import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

const { sendTelegramMessageResult, sendDiscordDM } = vi.hoisted(() => ({
    sendTelegramMessageResult: vi.fn(),
    sendDiscordDM: vi.fn(),
}));

vi.mock("@/features/telegram/lib/telegram-client", () => ({ sendTelegramMessageResult }));
vi.mock("@/features/integrations/discord/model/discord", () => ({ sendDiscordMessage: vi.fn(), sendDiscordDM }));
vi.mock("@/shared/lib/prisma");
vi.mock("./deliver", async (importOriginal) => {
    const actual = await importOriginal<typeof import("./deliver")>();
    return { ...actual, sendDirectMessage: vi.fn(actual.sendDirectMessage) };
});

import prisma from "@/shared/lib/prisma";
import { sendDirectMessageToManagers } from "./manager-delivery";
import { isDelivered, sendDirectMessage } from "./deliver";

const findPreference = prisma.dmPreference.findUnique as unknown as ReturnType<typeof vi.fn>;
const optedOut = (platform: "telegram" | "discord", id: string) => async ({ where }: { where: { platform_platformId: { platform: string; platformId: string } } }) =>
    where.platform_platformId.platform === platform && where.platform_platformId.platformId === id ? { dmOptOut: true } : null;

const message = { html: "<b>Quorum</b>" };

describe("sendDirectMessageToManagers", () => {
    beforeEach(async () => {
        vi.resetAllMocks();
        const actual = await vi.importActual<typeof import("./deliver")>("./deliver");
        vi.mocked(sendDirectMessage).mockImplementation(actual.sendDirectMessage);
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

    it("tags each send with its recipient position and whether it is the owner, never an id", async () => {
        await sendDirectMessageToManagers(
            { managerChatId: "1", coManagers: [{ chatId: "2", discordId: null }] },
            message,
            { eventId: 7 },
        );

        const contexts = vi.mocked(sendDirectMessage).mock.calls.map((c) => c[2]);
        expect(contexts).toEqual([
            { eventId: 7, recipient: 0, isOwner: true },
            { eventId: 7, recipient: 1, isOwner: false },
        ]);
    });

    it("does not mark a co-manager as the owner when the owner has no linked account", async () => {
        await sendDirectMessageToManagers({ coManagers: [{ chatId: "2", discordId: null }] }, message);

        expect(vi.mocked(sendDirectMessage).mock.calls[0][2]).toEqual({ recipient: 0, isOwner: false });
    });
});
