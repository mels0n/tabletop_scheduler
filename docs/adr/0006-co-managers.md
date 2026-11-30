# ADR 0006: Co-managers

- Status: Accepted
- Date: 2026-11-29

Extended by [ADR 0007](0007-promote-player-to-co-manager.md).

## Context

An event has one manager: whoever created it, and whoever they gave the manage link to. Running a group is often shared. One person books the table, another keeps the poll honest, a third handles the group chat. Until now the only way to share the manage page was to send the one admin link around, which has three problems.

- It is all or nothing. Anyone holding the link is indistinguishable from the original manager, and the manage page lets the holder rotate that link, which locks everyone else out.
- It cannot be taken back from one person. Rotating the link to remove one helper removes every helper, and the original manager too, until they pick up the new link.
- It says nothing about who is who. The manage page cannot tell the original manager from a helper, so it cannot protect the original manager's recovery identity (the linked Telegram or Discord account used to get back in when a link is lost).

ADR 0002 rules out accounts, so the answer has to be built from the same pieces as the existing admin link: a random token whose hash is stored.

## Decision

An event can have up to **5 co-managers** besides the original manager (the "owner").

**One token per co-manager.** Each co-manager is an `EventCoManager` row with its own admin link. The link carries a fresh 128-bit base62 token (ADR 0003); only its SHA-256 hash is stored, in a unique column, and the raw link is shown once, to whoever added them. Opening the link sets the same `tabletop_admin_<slug>` cookie the owner's link sets. The check in `features/auth/server/verify.ts` tries the owner first, exactly as before, and only then looks for a co-manager row of the same event whose hash matches. A token never matches across events. If the browser already holds the original manager's admin cookie, opening a co-manager link leaves that cookie alone and lands on the manage page with a notice, so the owner is never silently downgraded. Reissuing is a revocation: a new hash replaces the old one, and the row's linked Telegram and Discord identities and any pending link token are cleared in the same write, so neither the old link nor an identity cookie from a linked account keeps working. The co-manager links their accounts again after opening the new link. When a co-manager reissues their own link, the new token is set as their cookie in the same step, so they stay signed in.

**Who added whom.** Any manager, owner or co-manager, may add a co-manager, but it is tracked: each row records who added it (`addedById`, null when the original manager did), and the manage page shows "Added by" on each row. Removing a co-manager also removes everyone they added, directly or through others, so a co-manager's access cannot outlive the person who vouched for them. The removal is one explicit delete of the whole subtree, and the self-referencing foreign key cascades as well, so it holds on both database targets. Any manager may remove any co-manager, themselves included, which also clears the cookie of anyone who removed their own row. Reissuing a link is narrower: the original manager, the row's own holder, or someone who added them (transitively) may do it; any other manager is refused, so a sibling cannot take over or disconnect another co-manager's identity. Co-managers keep the power to cancel and delete the event, as the original manager does.

**Roles.** The check now reports who passed: `owner` or `co-manager`. `verifyEventAdmin` still answers yes or no, so every existing route keeps its behaviour. `resolveEventAccess` returns the role, and `requireEventOwner` throws `ForbiddenError` for anyone else.

**The owner-only boundary.** A co-manager can do everything on the manage page except what reaches the owner. These stay owner-only: rotating the owner's admin link, sending the owner a login link by direct message, minting the token that registers the owner's Telegram account, changing the owner's Telegram handle, and claiming the owner's Discord slot. Everything else (editing the event, slots and participants, finalizing, cancelling and deleting, reminders, connecting a group or channel, and adding and removing co-managers) is open to any manager; reissuing a co-manager's link follows the rule above. The owner has no `EventCoManager` row, so no co-manager action can name the owner, and nobody can remove them.

**The cap.** Five is enough for a table's worth of helpers and small enough that the manager list stays something a person can read and audit. The count is checked before the insert and again after it: an add that sees the count over the limit removes its own row and fails. Two simultaneous adds at the edge can therefore both fail, and the person just retries; the limit is never exceeded.

**Storage.** The `EventCoManager` table is additive: a new table with a foreign key to `Event` that cascades on delete. It also carries nullable `chatId`, `telegramHandle`, `discordId` and `discordUsername` columns, so a co-manager can be recognized by a signed Telegram or Discord identity the same way the owner can, plus `linkToken` and `linkTokenExpires` for the linking flow below, and the nullable `addedById` self-reference described above. A Telegram chat or Discord account is unique per event (a unique index on the event and the account id), so one identity always resolves to one row, even when two links race. All of them are nullable and additive, on both database targets.

**Linking an identity.** A co-manager can link their own Telegram or Discord account from their own row on the manage page. Nobody can link or unlink anyone else's, and none of these flows can reach the owner's fields.

- *Telegram.* **Link Telegram** mints a 128-bit token for the caller's own row, stored hashed with a 15 minute expiry, and opens `t.me/<bot>?start=cml_<token>`. The bot redeems it with one conditional write that sets `chatId` and `telegramHandle` and clears the token, so a replay, an expired token or a race links nothing. It only works in a private chat, and an account already linked to another co-manager of the same event is refused.
- *Discord.* **Link Discord** reuses the existing Discord sign-in with the same `identify` scope, so the verified bot needs no new review. The request carries an intent in the OAuth `state` (the same nonce-bound state the sign-in already uses). When the callback sees that intent and the visitor is signed in as a co-manager of that event, it writes `discordId` and `discordUsername` on that co-manager's row. Without the intent, or for anyone who is not a co-manager, nothing is written, and the owner path that claims the owner's Discord slot is unchanged.
- *Unlinking.* A co-manager can clear their own Telegram or Discord from their row. The row and its admin link stay. Removing a co-manager still deletes everything at once, and the account-level "unlink everywhere" for a platform now also clears that account from every co-manager row.

**Recovering a co-manager's link.** A co-manager who linked Telegram or Discord can ask for a login link from the public "Lost manager link" form by typing that linked handle, the same form the owner uses. If the handle is the owner's, the existing owner flow runs unchanged. Otherwise, if it matches a linked co-manager of that event, the same non-rotating flow runs for that row: a login link, valid for 15 minutes, for the matched identity is DMed to the matching platform only, together with the manage page address. Nothing is rotated, so the co-manager's admin link is never replaced and nobody who merely knows a handle can lock them out, and no long-lived credential is ever sent in a message. The shared 60 second cooldown on login links for that identity applies, enforced race-free when the token is created. One identity may be the owner of one event and a co-manager of another: each event resolves independently, and on a single event the owner always wins a match.

**Notifications.** Every manager direct message (today the quorum alerts) goes to the original manager and to each co-manager with a linked account, built by one helper in the notifications slice. It de-duplicates per platform, so a Telegram chat or Discord account shared between the owner and a co-manager, or between two co-managers, gets one message. Each recipient's own DM opt-out is honoured per platform id, and the per-platform results merge so the send counts as delivered once any manager receives it. The "tell me once" quorum flags settle on that merged result, so they behave as they do with a single manager, across the whole group. If the original manager's send fails but a co-manager's lands, the alert still counts as sent. If nobody receives it, the flags stay unset and a later vote retries. There is no per-recipient delivery record, so a retry messages every manager again; that repeat is accepted rather than adding a table. Group and channel posts are unchanged.

## Alternatives rejected

- **Share the owner link.** The status quo. It fails all three problems above and gives no way to protect the owner's own recovery identity.
- **One shared "helper" link for all co-managers.** Simpler, but it cannot be revoked per person, and it cannot show who has opened the page.
- **Accounts or invitations by email.** Ruled out by ADR 0002: no accounts, and no email address collected.
- **Co-managers identified only by a linked Telegram or Discord account.** That makes a co-manager unusable until they link something, and platform IDs are identifiers, not credentials (ADR 0002). The link is the credential; linking an identity is an optional convenience on top.
- **Make everything co-manager-accessible, including the owner's link rotation.** A co-manager could then lock the owner out of their own event. The owner-only boundary is what makes it safe to hand out a co-manager link casually.
- **A higher or unlimited cap.** More managers means more live links to track and more people who can delete the event. Raising the cap is a one-line change if it proves too low.

## Consequences

- Handing a co-manager link to someone gives them real power: they can finalize, cancel and delete the event, and add or remove other co-managers, including the one who added them (removing the person who added you removes you too). The manage page says so when it shows a link, and asks that it be shared privately.
- A co-manager who linked Telegram or Discord can get back in by handle through a short-lived login link, and any other manager can still reissue their link. A co-manager who never linked an account recovers only through another manager. Recovery never rotates anything, so it cannot be used to lock a co-manager out. Reissuing does revoke: it also disconnects the co-manager's linked accounts, so a manager who suspects a leaked link or a stale linked account can cut all of that person's access in one step. Removing a co-manager is the heavier cut: it also removes everyone that person added.
- Rotating the owner's link no longer affects co-managers, and reissuing a co-manager's link no longer affects the owner.
- Anything that stores or checks admin credentials has to consider two kinds of holder. A new action is open to every manager unless it reads or changes the owner's credentials or linked identity, in which case it uses `requireEventOwner`.
- Deleting an event deletes its co-managers with it. A rollback to a release without this table leaves the table unused and harms nothing.
