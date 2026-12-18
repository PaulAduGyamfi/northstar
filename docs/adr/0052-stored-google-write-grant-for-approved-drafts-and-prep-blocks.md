# ADR-0052 — A stored Google write grant puts approved drafts and prep blocks in place

**Status:** Accepted by Paul on 2026-12-18 ("i aprove allll", confirmed by him in the agent's session; NS-535, #1352). Proposed (decided by Paul on 2026-12-10, relayed by the orchestrator; awaiting his
accept on the PR) · **Date:** 2026-12-10

Amends ADR-0040 (its "writes stay per run" line and the "one grant for reads and writes"
alternative), ADR-0025 item 2 and ADR-0031 item 2 (ADR-0014's per-run token model), for these two
writers only.

## Context
An approved reply reaches Gmail drafts only when Paul runs `funnel drafts`, and an approved prep
plan reaches his Northstar calendar only when he runs `funnel prep`. Each asks for Google's consent
in the browser on every run (ADR-0014 item 3, ADR-0025 item 2, ADR-0031 item 2). ADR-0040 stored a
grant for reads only and kept every write per run.

On 2026-12-10 the orchestrator asked Paul: "Can the saved Google connection also write Gmail
drafts and add events to its own Northstar calendar, so approved replies and prep blocks go
through without you running anything?" Paul answered: **"Yes"**. He was told that Google's drafts
permission (`gmail.compose`) technically also allows sending, and that Northstar's code would only
ever create drafts.

Nothing about what gets written changes. The Gate still approves every reply and every plan
(ADR-0002), and the writers still verify that approval at the moment they act (ADR-0025 item 3,
ADR-0031 item 4). Only where the access token comes from changes.

## Decision
1. **A second stored grant, for writes only.** Paul connects it on Settings → "Gmail and
   Calendar" with its own button ("Let Northstar put approved drafts and prep blocks in place"),
   apart from the read grant, and disconnects it there too.
   - The consent asks for exactly `gmail.compose` and `calendar.app.created`, with
     `access_type=offline` and `prompt=consent`, never `include_granted_scopes`. It uses ADR-0040
     item 1's desktop flow (PKCE, a single-use `state`, the API's loopback callback).
   - It uses **its own Desktop OAuth client** (`GOOGLE_WRITES_OAUTH_CLIENT_ID` and `_SECRET`).
     Google keeps one grant per user and client, so the read grant's client would then report the
     write scopes on a refresh and its scope check would revoke it, and a client shared with the
     per-run consents would report their scopes too. On its own client the grant can only ever hold
     the two write scopes.
   - The scopes come from Google's answer. A grant with any other scope, or with only one of the
     two, is revoked and nothing is stored. A later refresh whose answer names any other scope is
     revoked at once and the grant marked broken; an answer listing no scopes is never used.
2. **Stored like the read grant, never with it.** The refresh token is sealed with the vault's
   envelope under its own domain (`northstar-google-write-grant:v1`) and its own row id, in its own
   table (`google_write_grant`, one row per candidate, insert and delete only), with its own
   append-only events. A sealed write grant never opens as the read grant or a tenant password, and
   the other way round.
3. **Opened only by the two writers.** Only the module in `packages/gateways` that swaps it for a
   short-lived access token opens it, behind its own kill switch (`google_writes`) and the `google`
   breaker. The token it gives back is the writer's own type (`GmailComposeAccess`,
   `CalendarWriteAccess`), built inside `packages/gateways`, so no caller ever holds a token another
   writer could use. The read worker, the read grant's module and the API never open it. A
   boundary test holds all of this.
4. **The writers don't change.** `writeReplyDraft` still re-hashes the stored draft, verifies the
   approval, claims it in the ledger and calls only `drafts.create`; nothing under `src/mail/` names
   a send, update or delete. `writePrepPlan` still inserts only into the calendar Northstar made,
   with `sendUpdates=none`. Their switches (`gmail_drafts`, `calendar_writes`), breakers, ledgers,
   idempotency keys and dead letters are unchanged.
5. **Two worker loops.** While the write grant is connected and on, the worker runs every few
   minutes: one loop puts approved replies into Gmail drafts (`funnel drafts`' steps), the other
   writes approved prep plans (`funnel prep`'s write half). Each asks Google only when something
   approved is waiting, holds the access token in memory for that pass only, and never puts it in
   Temporal's history, a span, an event, a log or an error. The commands stay, with their per-run
   consent, for Paul's use.
6. **Disconnect and reconnect** follow ADR-0040 item 4: revoke at Google first, then delete the
   row by its id; a reconnect revokes and deletes the old grant before storing the new one.

## Alternatives considered
- **Keep per-run consent (ADR-0025, ADR-0031):** nothing stored that can write, but approved work
  waits until Paul runs a command. He decided against it.
- **One grant for reads and writes:** one consent, but every 15-minute read would then hold a token
  that can write, and a leak of the read worker's token could create drafts. Two grants keep the
  read path read-only.
- **The read grant's client with an extra scope:** ADR-0040's scope check would revoke the read
  grant on its next refresh (item 1).

## Consequences
- + Approved replies show up in Gmail drafts, and approved prep blocks on the Northstar calendar,
  within minutes, with no command to run.
- − A stored grant that can write exists. With a copy of the database and the master key file,
  someone could create Gmail drafts, or send mail (`gmail.compose` allows it), and add events to
  calendars Northstar made, until Paul revokes it. The key file stays outside the database and the
  repo (ADR-0010). Northstar's own code still only creates drafts.
- − Paul creates and keeps a third Desktop OAuth client, with both write scopes on its consent
  screen. While his project's OAuth app is in "Testing", Google expires the grant after 7 days.
- − The worker now holds the vault key for writes too.
- − Both grants share the `google` breaker on Google's token endpoint, so its failures on either
  grant hold back reads and writes alike until it closes.
