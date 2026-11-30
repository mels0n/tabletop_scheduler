# ADR 0007: Promote a player to co-manager

- Status: Accepted. Extends [ADR 0006](0006-co-managers.md).
- Date: 2026-11-29

## Context

ADR 0006 lets a manager add a co-manager by typing a name. In practice the person is usually already on the event as a player, and retyping their name leaves nothing that ties the manager row to the player. The manage page cannot say which player a co-manager is, and nothing stops the same player being added twice.

The player row also holds identity columns written when someone votes: a Telegram chat id and Discord id (from signed identity cookies), a typed Telegram handle, and a Discord display name. It is tempting to copy these onto the new co-manager so they can get back in through their account. They do not mean what that implies. They record the account of the browser that voted, not the person the name claims to be.

## Decision

The manage page offers **Make co-manager** next to each player. It runs the same path as adding by name: any manager may do it, the cap of five applies, and `addedById` records who did it.

- `EventCoManager.participantId` is nullable and unique per event, so a player can be promoted once and the manage page shows the row as "Player: <name>".
- The foreign key is `ON DELETE SET NULL`. Removing the player later clears the link and the co-manager keeps their access. Removing the co-manager never touches the player.
- The co-manager is named after the player (cut to the name limit without splitting a character, "Player" if empty).
- Nothing is copied from the player's vote. The new row has no Telegram or Discord account. The co-manager links their own from their own row, exactly as for a co-manager added by name.

## Alternatives rejected

- **Copy the player's verified `chatId` and `discordId`.** They are verified only in the sense that a signed cookie said so, and the cookie proves the account of the browser that voted. A voter can enter someone else's name, several people can share a device, and a legacy row can have been claimed by whoever voted first. Copying would issue a manager credential that the promoter never chose and cannot see.
- **Copy every identity field, including the typed handle and the unsigned Discord display name.** Worse: both are free text that anyone can set to anything.
- **No link column.** Without `participantId` there is no once-per-player guard and no "Player: <name>" label, so the feature would be a name prefill and nothing more.

## Consequences

- Promotion is a deliberate act with one visible outcome: a one-time admin link that the promoter hands over. No access appears that the promoter did not create.
- A promoted co-manager who wants manager direct messages, or a way to recover a lost link, links their own Telegram or Discord first.
- The self-host schema gains one nullable column, an index and a unique index. Existing co-manager rows have a null `participantId`, so the upgrade needs no backfill.
