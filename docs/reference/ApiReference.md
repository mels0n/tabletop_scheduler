# API Reference

TabletopTime is primarily a user-facing Next.js application, but every interaction goes through an HTTP route you can call yourself. This page documents every route handler in `app/api/**/route.ts` plus the magic-link login route at `app/auth/login/route.ts`: 24 route files, 25 handlers. Every request body, query and path parameter is validated with a schema before use. A few manage-page actions (cancel, delete, reminder settings, connecting a Discord channel) are Next.js server actions rather than HTTP routes; they apply the same **event admin** check, including the admin token header.

## Conventions

**Base URL.** Routes are served from the app origin, for example `https://tabletoptime.us/api/event`. The magic-link login route lives at `/auth/login`, outside `/api`.

**Auth kinds.** Each route below names exactly one of these.

| Auth | Meaning |
|------|---------|
| none | Public. Anyone who knows the URL can call it. |
| event admin | The caller must be the event's admin: the `tabletop_admin_<slug>` cookie (set by the manage link), an `Authorization: Bearer <adminToken>` header, or a signed identity cookie that matches the event's stored manager. A co-manager's own admin link token works the same way (cookie or header) and passes this check for its own event only; the few actions that change the original manager's credentials or linked account are owner-only and return `403` to a co-manager (see [ADR 0006](../adr/0006-co-managers.md)). A request that fails this check gets `403`, on every route. |
| cron bearer | `Authorization: Bearer <CRON_SECRET>`. When `CRON_SECRET` is unset, every request is rejected, including loopback ones. The Docker image always generates a secret, so its internal scheduler is unaffected. |
| Telegram secret token | The `X-Telegram-Bot-Api-Secret-Token` header must match the secret registered with Telegram when the webhook was set. |
| Ko-fi token | The `verification_token` field inside the Ko-fi payload must match `KOFI_VERIFICATION_TOKEN`. |

**Admin token header.** Every route and form action marked **event admin** also accepts the admin token returned by [Create Event](#create-event) in a request header, so a server-side integration can manage its events without a browser:

```text
Authorization: Bearer <adminToken>
```

`x-admin-token: <adminToken>` is accepted as an alternative when the `Authorization` header is already taken. The header is checked exactly like the cookie: only the raw token works (the stored hash is refused), and a token only ever authorizes its own event, so another event's token gets `403`. Treat the token like a password: keep it server side and never put it in a URL you share.

**Authorization is checked before the body is parsed**, so an unauthorized caller learns nothing about validation.

**Identity cookies are signed.** `tabletop_user_chat_id` and `tabletop_user_discord_id` carry an HMAC signature. A bare platform ID, or a cookie with a bad signature, is ignored everywhere.

**Failures.** Every JSON failure has the same shape:

```json
{ "error": "Human readable message", "code": "validation" }
```

| Status | `code` | When |
|:------:|--------|------|
| 400 | `validation` | The body or path did not match the schema. Validation failures also include an `issues` array describing each bad field. |
| 401 | `unauthorized` | Missing or wrong cron bearer, Telegram secret token, or Ko-fi token. |
| 403 | `forbidden` | The caller is not the event admin. |
| 403 | `participant_not_owned` | A vote names an existing `participantId` the caller cannot edit (see [Submit Vote](#submit-vote)). |
| 404 | `not_found` | The event, slot, or participant does not exist **in this event**. IDs belonging to another event return 404, never an update. |
| 409 | `conflict` | The state changed underneath the request (for example, the event was already finalized). |
| 429 | `rate_limited` | A cooldown is in force. |
| 500 | `config` | The server is misconfigured. The body is `{ "error": "Internal error", "code": "config" }` and the detail is in the server log. |
| 500 | (none) | Unexpected failure. The body is `{ "error": "Internal error" }` and the detail is in the server log. |

A few routes predate this shape and are called out below: [Get Event Details](#get-event-details), the Discord OAuth routes, [Cleanup Cron](#cleanup-cron) on an internal failure, and [Health Check](#health-check). Their failure bodies carry `error` without a `code`.

---

## Event Management

### Create Event
**Endpoint:** `POST /api/event`
**Auth:** none

Creates a new event with candidate time slots. The response contains the plaintext admin token once. Only its hash is stored, so it cannot be shown again.

**Request body:**
```json
{
  "title": "D&D Session 0",
  "description": "Character creation night!",
  "minPlayers": 3,
  "maxPlayers": 6,
  "timezone": "America/Chicago",
  "slots": [
    { "startTime": "2026-11-01T18:00:00.000Z", "endTime": "2026-11-01T22:00:00.000Z" }
  ],
  "fromUrl": "https://callback.example.com/webhook",
  "fromUrlId": "ext-123",
  "eventType": "ONE_SHOT",
  "minSessions": 3
}
```

| Field | Type | Rules |
|-------|------|-------|
| `title` | string | 1 to 120 characters (surrounding whitespace is trimmed). |
| `description` | string | Optional, up to 2000 characters. |
| `slots` | array | 1 to 500 entries. Each needs `startTime` and `endTime` as ISO 8601 strings with an explicit offset (`Z` or `+hh:mm`), with start before end. |
| `minPlayers` | integer | Optional, 1 to 100. Default 3. |
| `maxPlayers` | integer or null | Optional. Null for no limit, otherwise at least `minPlayers` (and at most 1000). |
| `timezone` | string | Optional. Must be an IANA zone known to the runtime, such as `America/Chicago`. Default `UTC`. |
| `telegramLink` | string | Optional group invite link. Must start with `https://t.me/`. |
| `fromUrl` | string | Optional public `https` URL for [outbound webhooks](../guides/ExternalIntegrations.md). Plain `http`, credentials in the URL, and hosts that resolve to private, loopback or link-local addresses are rejected with 400. |
| `fromUrlId` | string | Optional caller-side ID (up to 200 characters) echoed back in every webhook payload. |
| `eventType` | string | `"ONE_SHOT"` (default) or `"CAMPAIGN"`. |
| `minSessions` | integer | 1 to 100. Required when `eventType` is `"CAMPAIGN"`: the minimum number of sessions to lock in when finalizing. |

If the caller carries a verified Telegram or Discord identity cookie, that identity is stored as the event's manager.

**Response (200):**
```json
{ "slug": "4fQ9xK2mT7bR1zVb7Rt0Wq", "id": 123, "adminToken": "7Hq2mZx9LcB4tR0vNe8KpW" }
```

`slug` is 22 letters and digits for new events (random, case-sensitive base62, 128 bits). Events created earlier keep their shorter slugs, so do not assume a fixed length. Keep `adminToken`: it is the credential for every **event admin** route, sent as the admin cookie or as `Authorization: Bearer <adminToken>`.

If `fromUrl` is set, creating the event queues a `CREATED` webhook. Its first delivery attempt is made right after this response is sent; if that fails, the webhook queue retries it.

### Pre-fill Creation Form
Link users to the "Create Event" page with query parameters at `https://tabletoptime.us/new`:

- `title` (string), `description` (string)
- `minPlayers` (number, default 3), `maxPlayers` (number)
- `slots` (string): JSON array of `[{startTime: ISO, endTime: ISO}]`
- `fromUrl` (string), `fromUrlId` (string)

Example: `https://tabletoptime.us/new?title=Raid%20Night&maxPlayers=8&minPlayers=8`

### Get Event Details
**Endpoint:** `GET /api/event/[slug]`
**Auth:** none

Read-only summary of an event.

**Response (200):**
```json
{
  "title": "Campaign Session 1",
  "description": "Weekly D&D game",
  "minPlayers": 3,
  "maxPlayers": 5,
  "status": "DRAFT",
  "timeSlots": [
    { "id": 123, "startTime": "2026-01-01T18:00:00.000Z", "endTime": "2026-01-01T22:00:00.000Z" }
  ],
  "_count": { "participants": 4 }
}
```
`status` is one of `DRAFT`, `FINALIZED`, `CANCELLED`. An unknown slug returns 404 with `{ "error": "Event not found" }` (no `code`).

### Submit Vote
**Endpoint:** `POST /api/event/[eventId]/vote`
**Auth:** none to vote; editing an existing participant needs one of the three ownership paths below

> The path segment of this route is the numeric **event ID**, not the slug, even though the folder is named `[slug]`. Every other `/api/event/[slug]/...` route takes the slug.

Records a participant's availability. Votes are replaced as a set: slots you leave out are cleared.

**Request body:**
```json
{
  "name": "Jane Doe",
  "participantId": 123,
  "linkTelegram": true,
  "linkDiscord": true,
  "votes": [
    { "slotId": 1, "preference": "YES", "canHost": true },
    { "slotId": 2, "preference": "NO", "canHost": false }
  ]
}
```

| Field | Type | Rules |
|-------|------|-------|
| `name` | string | 1 to 60 characters (trimmed). |
| `telegramId` | string | Optional Telegram handle, up to 64 characters, stored without `@` and lowercased. Display only: it is shown in group posts in place of the name and never links an identity. |
| `participantId` | integer | Optional. Present when editing an existing vote. |
| `votes` | array | At most 1000 entries, each `slotId` unique. `preference` is `YES`, `MAYBE`, or `NO`. `canHost` is an optional boolean (default false). Every slot must belong to this event, otherwise the request is rejected with 400. |
| `linkTelegram`, `linkDiscord` | boolean | Optional, default true. Set false to keep that platform identity off this participant. |
| `linkIdentity` | boolean | Optional legacy switch that sets both of the above when they are absent. |

Telegram and Discord identity is taken only from the caller's signed cookies. IDs or handles sent in the body are never used to link an identity.

**Editing.** A request that names an existing `participantId` is accepted through one of three paths:

1. **Participant cookie or identity.** The request carries the signed `tabletop_participant_<slug>` cookie issued when that participant first voted, or a verified Telegram or Discord identity that matches the participant row. The response refreshes the cookie.
2. **Event admin.** The caller is this event's admin: the admin cookie, `Authorization: Bearer <adminToken>` (or `x-admin-token`), or the manager's identity. This is the path for an integration editing a vote on behalf of one of its users: any participant of the event may be edited by id. The row is not marked, no participant cookie is set, and the caller's own identity cookies are never linked onto the row.
3. **Legacy row.** A row created before participant cookies existed (no `ownerCookieIssuedAt` marker) is accepted by its stored id. The response sets the cookie and the row is marked, so the next edit from any other browser needs path 1 or 2.

Anything else returns 403 with `code: "participant_not_owned"`, including an admin token that belongs to a different event.

**Capacity.** On a finalized event the capacity check and the participant's status change happen in one transaction, so two simultaneous votes cannot overbook the event.

**After the response.** The pinned dashboards are refreshed on every vote. The group or channel gets an "updated their availability" post at most once per participant per `VOTE_ANNOUNCE_COOLDOWN_MINUTES` (default 60). The first vote that makes the event viable stamps it as having reached quorum, which stops voting reminders, and the organizer gets a quorum DM if they have a linked account.

**Response (200):**
```json
{ "success": true, "participantId": 456 }
```

### Suggest Time Slot
**Endpoint:** `POST /api/event/[slug]/slot/suggest`
**Auth:** none

Lets any attendee propose a new slot when existing options do not work. Not allowed on finalized or cancelled events (400), or once the event has 500 time options (400).

**Request body:**
```json
{
  "suggesterName": "Jane Doe",
  "startTime": "2026-11-05T18:00:00.000Z",
  "endTime": "2026-11-05T22:00:00.000Z"
}
```
`suggesterName` is 1 to 50 characters. `startTime` must be before `endTime`. The connected group or channel is told who suggested the new time.

**Response (200):** `{ "success": true }`

---

## Host Operations

### Add Time Slot
**Endpoint:** `POST /api/event/[slug]/slot`
**Auth:** event admin

Adds a slot. Not allowed on finalized or cancelled events (400), or once the event has 500 time options (400).

**Request body:** `{ "startTime": "ISO8601", "endTime": "ISO8601" }` with start before end.
**Response (200):** `{ "success": true, "slot": { "id": 1, "startTime": "...", "endTime": "..." } }`

### Modify Time Slot
**Endpoint:** `PATCH /api/event/[slug]/slot/[slotId]`
**Auth:** event admin

Changes a slot's times and clears the votes on it. Not allowed on finalized or cancelled events (400). A `slotId` from another event returns 404.

**Request body:** `{ "startTime": "ISO8601", "endTime": "ISO8601" }`
**Response (200):** `{ "success": true }`

### Delete Time Slot
**Endpoint:** `DELETE /api/event/[slug]/slot/[slotId]`
**Auth:** event admin

Deletes a slot and its votes. Same restrictions as modify.

**Response (200):** `{ "success": true }`

### Finalize Event
**Endpoint:** `POST /api/event/[slug]/finalize`
**Auth:** event admin

Locks the event on a slot (or, for campaigns, several). The slot, the host participant, and every participant updated must belong to this event. A foreign `slotId` or `houseId` returns 404 and nothing changes. The status change is conditional on the event still being a draft, so finalizing twice returns 409 and the second caller changes nothing.

**ONE_SHOT events**
- **Content-Type:** `multipart/form-data`
- **Fields:** `slotId` (required), `houseId` (optional participant ID of the host), `location` (optional text, up to 200 characters).
- **Response:** a `307` redirect to `/e/<slug>/manage`.

**CAMPAIGN events**
- **Content-Type:** `application/json`
- **Body:**
```json
{
  "slotIds": [101, 104, 107],
  "houseId": "42",
  "location": "John's House",
  "participantIds": [1, 2, 3]
}
```
- `slotIds` (required): 1 to 500 unique slot IDs to lock in as sessions.
- `houseId` (optional): participant ID of the host, as a number or a numeric string.
- `location` (optional): text, up to 200 characters.
- `participantIds` (optional): explicit attendee list. Without it, attendees come from the votes.
- **Response (200):**
```json
{ "success": true, "sessionCount": 3, "warning": "Fewer sessions selected than the minimum." }
```
`warning` appears (and is non-blocking) when fewer sessions are chosen than the event's `minSessions`.

### Update Location
**Endpoint:** `POST /api/event/[slug]/location`
**Auth:** event admin

Updates the location after finalization and refreshes the pinned dashboards.

**Request body:** `{ "location": "New Place" }` (0 to 200 characters)
**Response (200):** `{ "success": true, "location": "New Place" }`

### Remove Participant
**Endpoint:** `DELETE /api/event/[slug]/participant/[participantId]`
**Auth:** event admin

Removes a participant and their votes. If the event is finalized and full, removing an accepted participant promotes the next person on the waitlist. A participant ID from another event returns 404.

**Response (200):** `{ "success": true }`

### ICS Export
**Endpoint:** `GET /api/event/[slug]/ics`
**Auth:** none

Downloads an iCalendar file for a finalized event. For campaigns, `?slot=<slotId>` downloads one session and no parameter downloads all of them. Returns `text/calendar`, or a plain-text 404 if the event is missing or not finalized.

### Event Admin Magic Link
**Endpoint:** `GET /api/event/[slug]/auth?token=<token>`
**Auth:** the token itself

Exchanges the admin token (from the link shown at creation, or a co-manager's own link token for this event) for the admin cookie.

**Behavior:** a valid token sets `tabletop_admin_<slug>` and redirects to `/e/<slug>/manage`. A co-manager token of this event is accepted the same way after the owner check; if the browser already holds the original manager's admin cookie, that cookie is kept and the redirect is `/e/<slug>/manage?notice=already-owner`. It never sets a Telegram or Discord identity cookie: holding the token says nothing about who the event's stored manager is. A missing token redirects to `/e/<slug>`. A wrong token redirects to `/e/<slug>?error=invalid_token`, and an internal failure to `/e/<slug>?error=server_error`. Only the real token works: the stored hash is not accepted as a password. A token from an older release that is still stored in plaintext is accepted and rewritten as its hash.

---

## Authentication

### Magic Link Login
**Endpoint:** `GET /auth/login?token=<token>`
**Auth:** the token itself

Redeems a login link that a bot sent by direct message. The token is short-lived (15 minutes) and is issued for one platform. It can be opened again until it expires, so a chat app's link preview cannot use it up.

**Behavior:** on success, sets the signed identity cookie (and the display-name cookie) for the Telegram or Discord account the link was issued to and redirects to `/profile?success=logged_in`. Failures redirect to `/profile?error=missing_token`, `invalid_token`, `expired_token`, or `server_error`.

### Start Discord OAuth
**Endpoint:** `GET /api/auth/discord?flow=<login|connect>&returnTo=<path>&intent=co-manager-link`
**Auth:** none

Redirects to Discord's authorization page. `flow=login` (the default) asks for the `identify` scope only. `flow=connect` asks for `bot identify` and the bot permissions View Channels, Send Messages, Manage Messages, Embed Links and Read Message History. `returnTo` must be a same-origin path (it must start with a single `/`); anything else falls back to `/`. `intent=co-manager-link` (login flow only, no extra scope) is carried in the OAuth `state`; any other value is dropped. The request sets a short-lived `tabletop_oauth_nonce` cookie and puts the same nonce in the OAuth `state`.

**Response:** a redirect to Discord, or 500 `{ "error": "Missing DISCORD_APP_ID" }` if `DISCORD_APP_ID` is not set.

### Discord OAuth Callback
**Endpoint:** `GET /api/auth/discord/callback?code=...&state=...`
**Auth:** none (the nonce and Discord's code are the proof)

The redirect target registered in the Discord Developer Portal. The `state` nonce must match the `tabletop_oauth_nonce` cookie, otherwise the request is rejected with 400 `{ "error": "Invalid OAuth state" }`. Both flows set the signed Discord identity cookies. In the `login` flow, if the caller returns to a `/manage` page and is already verified as that event's admin, the Discord account is saved as the event's manager (only when no Discord manager is set, and only for the original manager, never for a co-manager). With `intent=co-manager-link`, a caller signed in as a co-manager of that event gets the Discord account saved on their own co-manager row instead, and no event field changes. If that link is refused (not a co-manager, or the account is already linked to another co-manager of the event), the redirect carries `?error=discord_link_failed`. With the bot-add flow, a signed one-hour `tabletop_discord_guild_<slug>` cookie records which server the admin just added the bot to (taken from Discord's token response, never from the query string), and only that server's channels can then be listed or connected. Connecting a channel never changes the event's manager.

**Response:** a redirect to `returnTo`, with an `error` query parameter (`token_failed`, `profile_failed`) on failure. If Discord itself reports an error, the redirect goes to `/?error=discord_auth_failed`.

### Clear Session
**Endpoint:** `POST /api/auth/clear-session`
**Auth:** none

Deletes the identity cookies (`tabletop_user_chat_id`, `tabletop_user_discord_id`) and their display-name cookies (`tabletop_user_telegram_name`, `tabletop_user_discord_name`). Event admin cookies (`tabletop_admin_*`) are kept, because for a manager who never linked an account they are the only admin access on that browser. Called by the error boundary when a stale cookie crashes the page.

**Response (200):** `{ "cleared": true }`

---

## Utility Endpoints

### Validate Events
**Endpoint:** `POST /api/events/validate`
**Auth:** none

Tells the client which of its remembered event slugs still exist.

**Request body:** `{ "slugs": ["4fQ9xK2mT7bR1z", "Zp3LwN8cV0hJ5q"] }` (at most 50 slugs; more returns 400)

**Response (200):**
```json
{
  "validSlugs": ["4fQ9xK2mT7bR1z"],
  "events": [
    { "slug": "4fQ9xK2mT7bR1z", "id": 123, "status": "FINALIZED", "scheduledDate": "2026-11-01T18:00:00.000Z" }
  ]
}
```
`scheduledDate` is omitted for events that are not finalized.

### Health Check
**Endpoint:** `GET /api/health`
**Auth:** none

Returns `{ "status": "ok" }` when the process is up, without touching any dependency. With `?deep=1` it also runs `SELECT 1` against the database and returns `{ "status": "ok", "db": "ok" }`, or `503 { "status": "degraded", "db": "error" }` if the query fails. The Docker healthcheck uses the shallow form.

### Community Stats
**Endpoint:** `GET /api/stats`
**Auth:** none

Public community counts, the same ones the homepage badges show. The README badges read this endpoint, so the key names are stable.

**Response (200):** `{ "eventsActive": 207, "votingOpen": 152, "playersActive": 787, "gamesLockedIn": 153 }`. `eventsActive` counts every retained event, `votingOpen` the events still in `DRAFT`, `playersActive` the participants, and `gamesLockedIn` the finalized one-shots plus locked campaign sessions. Expired events are deleted, so these are current counts, not all-time totals. Sent with `Cache-Control: public, s-maxage=3600, stale-while-revalidate=3600` and `Access-Control-Allow-Origin: *`. A database failure returns `500 { "error": "Internal error" }` with `Cache-Control: no-store`, so a bad reading is never cached. Self-hosted instances return `404 { "error": "Not found", "code": "not_found" }`.

---

## Integrations

### Telegram Webhook
**Endpoint:** `POST /api/telegram/webhook`
**Auth:** Telegram secret token

Entry point for Telegram Bot API updates when the bot runs in `webhook` mode. A request without the correct `X-Telegram-Bot-Api-Secret-Token` header gets 401. Once the header checks out the route always answers `200 { "ok": true }`, including when handling the update throws, so Telegram does not redeliver the same update in a loop. Repeats of the same `update_id` are processed once.

**Handled messages** (in polling mode the same handler runs, so behavior is identical):
- `/connect <slug> <code>`: connects the chat to the event. The code is shown with the command on the event's manage page and is bound to the event, so only someone who can open that page can connect a chat. A bare `/connect <slug>`, `/start <slug>`, or a pasted event link gets a reply telling the sender to use the command from the manage page, and binds nothing.
- `/start login` (or a bare `/start`) in a private chat: DMs a 15-minute login link. In a group, `/start login` gets a reply asking the sender to message the bot privately, and a bare `/start` is ignored.
- `/start rec_<token>`: completes the 15-minute, one-time registration link from the manage page's "Register for Magic Links" button, saving the sender's Telegram account as the event's manager. The sender needs a Telegram username, and if the event already has a Telegram manager handle, the sender must be that account.

### Configure Telegram Webhook
**Endpoint:** `GET /api/telegram/setup`
**Auth:** cron bearer

Registers (or re-registers) the webhook URL with Telegram, using `NEXT_PUBLIC_BASE_URL` and the bot token.

**Response (200):** `{ "success": true, "message": "Webhook configured successfully" }`. Missing `TELEGRAM_BOT_TOKEN` or `NEXT_PUBLIC_BASE_URL` returns 500 with `code: "config"`; a failed registration returns `500 { "success": false, "error": "Webhook setup failed" }`.

### Ko-fi Donation Webhook
**Endpoint:** `POST /api/kofi/webhook`
**Auth:** Ko-fi token

Receives donation notifications from Ko-fi. Configure it at `ko-fi.com/manage/webhooks`.

**Content-Type:** `application/x-www-form-urlencoded`, with a single field `data` containing the payment details as JSON.

**Behavior:**
- The `verification_token` is compared (in constant time) with `KOFI_VERIFICATION_TOKEN` **before** anything is logged. A wrong token returns 401. An unset `KOFI_VERIFICATION_TOKEN` rejects every request.
- Only `message_id`, `type`, and `amount` are ever logged.
- Private donations are acknowledged and not stored.
- Public donations are stored once per `kofi_transaction_id`, so Ko-fi retries are harmless.
- The raw payload is not stored. The supporter's email is never stored.
- A database failure returns 500, so Ko-fi retries the delivery.

**Stored fields:**
| Field | Source | Notes |
|-------|--------|-------|
| `fromName` | `from_name` | Supporter display name |
| `message` | `message` | Optional public message |
| `amountCents` | `amount` | Parsed to integer cents |
| `isPublic` | `is_public` | Only public donations are stored and displayed |
| `type` | `type` | Donation, Subscription, Commission, Shop Order |

**Response (200):** `{ "status": "ok" }`

---

## Scheduled Jobs

These routes are called by a scheduler, never by a browser. All three accept `GET` only and require the cron bearer (401 `unauthorized` otherwise).

| Route | Cadence | Scheduler |
|-------|---------|-----------|
| `GET /api/cron/cleanup` | daily | Vercel Cron at 00:00 UTC (hosted), the container's internal loop (Docker). |
| `GET /api/cron/reminders` | every 10 minutes | Supabase `pg_cron` (hosted), the container's internal loop (Docker). A GitHub Actions workflow calls it every two hours as a backstop. |
| `GET /api/cron/webhooks` | every 5 minutes | Supabase `pg_cron` (hosted), the container's internal loop (Docker). |

### Cleanup Cron
**Endpoint:** `GET /api/cron/cleanup`
**Auth:** cron bearer

Deletes expired events and their related rows in batches, unpins any dashboard messages first, and removes expired login tokens. Retention, all adjustable with the `CLEANUP_RETENTION_DAYS_*` variables:

- one-shot events: 1 day after the finalized slot ends
- campaigns: 1 day after the last scheduled session ends
- drafts: 1 day after the last proposed slot ends (a draft with no slots: 1 day after creation)
- cancelled events: 1 day after cancellation

**Response (200):** `{ "success": true, "deleted": 4, "deletedLoginTokens": 2, "errors": 0, "scanned": 40 }`. An internal failure returns `500 { "error": "Internal Server Error" }`.

### Reminders Cron
**Endpoint:** `GET /api/cron/reminders`
**Auth:** cron bearer

Runs the voting and session reminders for Telegram and Discord. A reminder is claimed in the database before it is sent, so overlapping runs send nothing twice, and a late run still sends once. Voting reminders go out at the organizer's chosen time on the chosen weekdays (in the event's timezone), up to 18 hours late, only while the event has a future time option and has not reached quorum. Session reminders go out once per finalized session, between the chosen lead time (2 hours, 1 day or 2 days) and the session start. If no bot is configured it returns `{ "success": true, "skipped": "no bot configured" }`.

**Response (200):** `{ "success": true, "voting": ..., "session": ... }` with a summary of each run. Returns 500 if a whole run failed.

### Webhooks Cron
**Endpoint:** `GET /api/cron/webhooks`
**Auth:** cron bearer

The retry path for outbound webhooks. Each webhook already gets one delivery attempt right after the action that queued it; this job picks up every row still due (pending, or waiting out its retry delay). Rows are claimed atomically, by this job and by the immediate attempt alike, so a webhook is never sent twice at once. A run stops starting new deliveries after 45 seconds and leaves the rest for the next run. See [External Integrations](../guides/ExternalIntegrations.md) for the signature header and retry policy.

**Response (200):** `{ "processed": 3, "sent": 2, "retried": 1, "failed": 0, "deferred": 0 }`

---

## Outbound Webhooks

When an event is created with a `fromUrl`, TabletopTime posts JSON lifecycle updates (`CREATED`, `FINALIZED`, `CANCELLED`) to it. Payload shapes, the `X-Tabletop-Signature` header, and the retry policy are documented in [External Integrations](../guides/ExternalIntegrations.md).

Every delivery carries `X-Tabletop-Signature: sha256=<hex HMAC-SHA256 of the raw body>`. The HMAC key is the destination's signing key, derived from its origin: `hex(HMAC-SHA256(key = SESSION_SECRET, message = "webhook-signing" + NUL + origin(fromUrl)))`, used as its 64-character hex string. Each destination origin has its own key, which the operator shares with that integrator out of band. `CRON_SECRET` is not involved in signing.

---

## Changes for integrators (2026-10)

What changed in October 2026 for anyone calling this API from their own code.

- **Webhooks arrive sooner.** Each webhook gets its first delivery attempt immediately after the action that caused it (create, finalize, cancel). Failures are retried by the queue every 5 minutes with growing backoff, and a webhook is marked `FAILED` after 12 attempts. Every delivery carries `X-Tabletop-Signature`, `X-Tabletop-Event-Id` and `X-Webhook-Id` (stable across retries). The signature formula is under [Outbound Webhooks](#outbound-webhooks) and in [External Integrations](../guides/ExternalIntegrations.md).
- **`fromUrl` must be a public `https` URL.** `http`, credentials in the URL, and hosts that resolve to private, loopback or link-local addresses are rejected with 400 at creation, and checked again before every delivery.
- **Strict validation on [Create Event](#create-event).** `title` 1 to 120 characters; `description` up to 2000; 1 to 500 `slots`, each with ISO 8601 `startTime` before `endTime`; `minPlayers` 1 to 100; `maxPlayers` null or at least `minPlayers`; `timezone` a real IANA zone; `telegramLink`, when given, must start with `https://t.me/`. Anything else returns 400 with an `issues` array.
- **Slugs and tokens carry 128 random bits.** New slugs and admin tokens are 22 characters (letters and digits, case-sensitive). Events and tokens created earlier keep their shorter forms and still work, so do not assume any fixed length or format.
- **Errors share one shape.** Failures return `{ "error": "...", "code": "..." }` (see [Conventions](#conventions)), and every **event admin** route returns 403 to a caller that is not the admin.
- **[Validate Events](#validate-events) accepts at most 50 slugs** per request.
- **Admin token header.** Every **event admin** route accepts `Authorization: Bearer <adminToken>` (or `x-admin-token`), so integrations no longer need a browser cookie.
- **Editing a participant by id needs proof.** [Submit Vote](#submit-vote) with an existing `participantId` needs the admin token header, the participant cookie, or a linked identity. An integration editing on behalf of its users sends the admin token header.
- **Pages no longer load inside an iframe.** Every page is served with `X-Frame-Options: DENY`. Link to TabletopTime or open it in a new window instead of embedding it.
