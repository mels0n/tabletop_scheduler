# ADR 0008: Browser translation instead of in-app i18n

- Status: Accepted
- Date: 2026-11-30

## Context

Issue #95 asked for language support. Chrome, Edge and Safari already offer to translate a page, and readers use it. That path turned out to be unreliable for this app, for reasons that are not about missing translations.

- **Translation breaks React.** Google Translate replaces text nodes with `<font>` elements. When React later updates or removes a text node it still holds a reference to, the DOM call throws `NotFoundError` on `removeChild` or `insertBefore`, and the page goes blank (facebook/react#11538). Vote counts, status messages and conditional text all hit this.
- **Dates were pinned to en-US numeric formats.** A reader's translation cannot fix "11/12", which is Nov 12 or 11 Dec depending on the reader.
- **Chat messages go to whole groups.** Telegram and Discord messages are built on the server and posted to a group where members read different languages. There is no single reader locale to render them in.

## Decision

The app has no in-app i18n. It is made to work well under browser page translation instead.

- Browser-rendered dates use the reader's own locale with the month spelled out, through `ClientDate` and the `formatLocaleDate` presets. Blog dates are spelled out in UTC.
- Bot and chat messages stay en-US.
- User-entered names, titles, locations, chat handles and the brand carry `translate="no"`. Event descriptions deliberately stay translatable, because they are prose.
- A client-only guard patches `Node.prototype.removeChild` and `Node.prototype.insertBefore`. A `removeChild` of a node that is not a child is ignored. An `insertBefore` whose reference node is detached appends instead of throwing.
- A number that changes live sits in its own element, so React updates that element's text and the update survives translation.

## Alternatives rejected

- **An i18n library such as next-intl.** Every new string carries an ongoing cost, the result is still machine translation, and it covers neither user-entered content nor the group messages the bots post.
- **No guard.** Pages blank out for readers who translate, which is the failure this decision exists to remove.
- **Disabling translation site-wide** with `translate="no"` on the page or the `notranslate` meta tag. It removes a feature readers rely on.
- **Error boundaries.** The subtree still blanks, only with a fallback in its place.

## Consequences

- The patch is global. It affects every script on the page and also hides genuine `removeChild` and `insertBefore` bugs of the same shape.
- Recheck the guard on every React major upgrade. The reproduction test in `shared/lib/translation-guard.test.tsx` is the tripwire for removing it.
- New browser-rendered dates must use the presets in `shared/lib/locale-date.ts`.
- New user-entered text must carry `translate="no"`.
