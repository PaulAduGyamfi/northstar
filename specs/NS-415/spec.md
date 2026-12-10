# NS-415: put approved Gmail drafts and prep blocks in place from a stored write grant

Status: slice 1 merged (#998); slice 2 being built
Issue: #982 (agent-filed, Parent: #794)
Requirements: RPL-002, CAL-003, NFR-SEC-001, NFR-SEC-002, OBS-001, RES-006
Rules that apply: ADR-0002, ADR-0010, ADR-0025, ADR-0031, ADR-0040, ADR-0052 (new),
`.claude/rules/db.md`, `.claude/rules/gateways.md`, `.claude/rules/web.md`

## Why
Paul, 2026-12-10, answering "Can the saved Google connection also write Gmail drafts and add
events to its own Northstar calendar, so approved replies and prep blocks go through without you
running anything?": **"Yes"**. Today both need him to run `funnel drafts` or `funnel prep` and click
through Google's consent each time. ADR-0052 records the decision.

## Behavior
- **The write grant (slice 1: storage, the gateway and its boundary tests).** A second stored Google grant, `google_write_grant`, its own table
  and append-only `google_write_grant_event`, sealed under its own vault domain
  (`northstar-google-write-grant:v1`) and row id. Exactly `gmail.compose` and
  `calendar.app.created`, on its own Desktop OAuth client (`GOOGLE_WRITES_OAUTH_CLIENT_ID` /
  `_SECRET`). Any other scope is revoked and nothing stored; a refresh naming another scope revokes
  it and marks it broken; `invalid_grant` marks it broken.
- **Opening it.** Only `packages/gateways`' write-access module opens it, behind the new
  `google_writes` kill switch and the `google` breaker, and it hands back only the writers' own
  token types (`GmailComposeAccess`, `CalendarWriteAccess`). A boundary test keeps the read worker,
  the read grant's module and the API from opening it.
- **Connect and disconnect (slice 2).** Settings → "Gmail and Calendar" gets a second card, "Drafts
  and prep time" (its button "Let Northstar add approved drafts and prep time"), with Connect and Disconnect, through the
  API's session routes and a callback of its own (`/auth/google/writes/callback`, its own pending
  store, so a state issued for one grant never finishes the other), as the read grant's do. Reconnect revokes and
  deletes first, as the read grant's route does (slice 1's `finishGoogleWriteConnect` already
  revokes a grant it can't store). Its client loader (`GOOGLE_WRITES_OAUTH_CLIENT_*`, an
  `.env.example` line) refuses a client id equal to the reads client's or the per-run consents'
  (from the security review: on a shared client Google folds the grants' scopes together), and a
  boundary check keeps every `apps/api` file but the wiring from naming the write grant.
- **Worker loops (slice 3).** `gmail-drafts` and `prep-writes` loops run every 5 minutes while the
  grant is connected and `google_writes` is on: the `funnel drafts` steps (`writeReplyDraft`, the
  ledger, `verifyApproval`, `gmail_drafts` switch and breaker) and the `funnel prep` write half
  (`writePrepPlan`, `calendar_writes`). Each asks Google only when something approved waits; the
  access token is held in memory for that pass only. Claims, idempotency and dead letters are the
  commands' own. Status lists both loops.
- **Boundaries kept.** Nothing under `src/mail/` names a send, update or delete endpoint; the
  calendar writer only inserts into its own calendar; nothing outside the writers opens the write
  grant.

## Acceptance criteria
- A connect whose answer holds any scope but exactly the two write scopes stores nothing and asks
  Google to revoke it.
- The read grant's module and the read worker can't open the write grant (boundary test), and the
  write grant can't open as the read grant or a tenant password (domain test).
- While `google_writes` is off, a pass asks Google nothing and writes nothing.
- An approved reply becomes one Gmail draft and an approved prep plan one set of events, once each,
  however many passes run (the existing ledgers).
- Disconnect revokes at Google first, then deletes the row by its id.

## Failure modes
- Google refuses (`invalid_grant`): the grant is broken, Settings says to reconnect, the loops ask
  nothing.
- Google doesn't answer: the `google` breaker counts it; no letter.
- A write the writer refuses for good: the commands' existing dead letters (`mail.draft_write`,
  `calendar.prep_write`).

## Observability
- Events `google.write_connected`, `google.write_disconnected`, `google.write_grant_broken`,
  `google.write_revoke_failed`, fixed-word feed lines, the row id only.
- Spans: the token swap's outcome only; the loops' passes with counts and codes; never a token.

## Out of scope
- Sending mail. Writing any calendar but Northstar's own. Changing what the Gate approves.

## Open questions
- None blocking; Paul accepts ADR-0052 on the PR.
