import { describe, it, expect } from 'vitest';
import { managerRecipients } from './manager-recipients';

describe('managerRecipients', () => {
    it('is the owner alone when there are no co-managers', () => {
        expect(managerRecipients({ managerChatId: '1', managerDiscordId: 'd1' })).toEqual([
            { telegramChatId: '1', discordUserId: 'd1' },
        ]);
        expect(managerRecipients({ managerChatId: '1', managerDiscordId: null, coManagers: [] })).toEqual([
            { telegramChatId: '1', discordUserId: null },
        ]);
    });

    it('lists the owner first, then each co-manager', () => {
        expect(
            managerRecipients({
                managerChatId: '1',
                coManagers: [
                    { chatId: '2', discordId: null },
                    { chatId: null, discordId: 'd3' },
                ],
            }),
        ).toEqual([
            { telegramChatId: '1', discordUserId: null },
            { telegramChatId: '2', discordUserId: null },
            { telegramChatId: null, discordUserId: 'd3' },
        ]);
    });

    it('drops a co-manager with nothing linked, and an event with nobody linked has no recipients', () => {
        expect(managerRecipients({ coManagers: [{ chatId: null, discordId: null }] })).toEqual([]);
        expect(managerRecipients({})).toEqual([]);
        expect(managerRecipients({ managerChatId: null, managerDiscordId: null, coManagers: null })).toEqual([]);
    });

    it('messages a shared Telegram chat once, whether shared with the owner or between co-managers', () => {
        expect(
            managerRecipients({
                managerChatId: '1',
                coManagers: [
                    { chatId: '1', discordId: null }, // owner's chat again: dropped entirely
                    { chatId: '2', discordId: null },
                    { chatId: '2', discordId: 'd9' }, // chat already covered: Discord only
                ],
            }),
        ).toEqual([
            { telegramChatId: '1', discordUserId: null },
            { telegramChatId: '2', discordUserId: null },
            { telegramChatId: null, discordUserId: 'd9' },
        ]);
    });

    it('messages a shared Discord account once, keeping the other platform of each recipient', () => {
        expect(
            managerRecipients({
                managerDiscordId: 'd1',
                coManagers: [{ chatId: '5', discordId: 'd1' }],
            }),
        ).toEqual([
            { telegramChatId: null, discordUserId: 'd1' },
            { telegramChatId: '5', discordUserId: null },
        ]);
    });
});
