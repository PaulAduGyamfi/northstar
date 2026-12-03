# ADR-0040 — A stored, read-only Google grant for Gmail and Calendar reads

**Status:** Proposed (Paul's acceptance with item 6's third use was relayed in chat on 2026-12-03; he confirms it on the slice 5b PR) · **Date:** 2026-12-02

## Context
ADR-0014 (item 3) and ADR-0026 (item 2) keep the Google access token in memory for one run and
store no refresh token. So `funnel inbox` and `funnel interviews` run only when Paul starts them,
and he clicks through Google's consent every time. On #400 he chose that, with no schedule.

On #566 (NS-320) Paul decided otherwise, on 2026-12-02: keep a long-lived Google sign-in, stored
encrypted, so Gmail and Calendar are read automatically. "Done" there is replies and rejections
showing up in the Inbox without Paul running anything (INB-001, INB-002, CAL-002). NFR-SEC-001
requires OAuth tokens to be encrypted at rest. NFR-SEC-002 asks for the least scope.

This record supersedes ADR-0014 item 3 and ADR-0026 item 2 **for reads only**. Every write keeps
its own consent each run and still goes through the Gate: Gmail drafts (`gmail.compose`,
ADR-0025, `funnel drafts`) and prep blocks (`calendar.app.created`, ADR-0031, `funnel prep`).

## Decision
1. **One grant, two read scopes, nothing else.**
   - Paul connects once in Settings ("Gmail and Calendar").
   - The consent asks for exactly `gmail.readonly` and `calendar.events.readonly`, with
     `access_type=offline` and `prompt=consent`.
   - It uses ADR-0014's desktop flow: PKCE (S256), a random single-use `state`, and a loopback
     redirect. The redirect is the API's own `http://127.0.0.1:<NORTHSTAR_API_PORT>/auth/google/callback`.
   - It uses **its own Desktop OAuth client** (`GOOGLE_READS_OAUTH_CLIENT_ID` and `_SECRET`), not
     the one the per-run consents share. Google keeps one grant per user and client, so on a shared
     client a refresh could report the write scopes Paul granted for drafts or prep blocks, and a
     revoke on Disconnect would also revoke those. On its own client the grant can only ever hold
     the two read scopes.
   - The scopes come from Google's answer. A grant with any other scope, or with only one of the
     two, is refused and nothing is stored. `include_granted_scopes` is never sent.
2. **The refresh token is sealed and stored on its own.**
   - It is sealed with the vault's envelope encryption: ADR-0010's master key from
     `VAULT_MASTER_KEY_FILE`, a fresh data key and AES-256-GCM. Its associated data has its own
     domain (`northstar-google-grant:v1`, never the vault's) and the grant's own row id, so a
     sealed grant never opens as a tenant password, a tenant password never opens as a grant, and
     an older sealed grant can't be swapped into a newer row.
   - It is stored in `google_grant`: one row per candidate, the sealed bytes and `connected_at`.
     The scopes aren't stored: Google's answer to every refresh is checked instead (item 5).
   - This is not `vault_secret`, which is append-only and holds tenant passwords opened under a
     Gate decision. Rows in `google_grant` can be deleted, so "Disconnect" really removes the
     sealed copy.
   - What happened to the grant goes in append-only `google_grant_event`: `connected`,
     `disconnected`, `broken` and `revoke_failed`.
3. **Opening it needs no Gate decision.** The grant reads; it can't send, label, delete or write
   a calendar. Paul gave it himself, in his own session. So the vault's rule ("decrypted only
   under an approval or policy decision", ADR-0010 item 2) doesn't apply to it. Instead:
   - It is opened only inside `packages/gateways`, by the module that swaps it for a short-lived
     access token (`googleReadAccess`). The token comes back as `GoogleReadToken`, which prints
     `[redacted]`. The caller's wiring unwraps it once into the reader's own type (`GmailAccess`,
     `CalendarAccess`; `packages/gateways` doesn't depend on `packages/inbox`), and holds it in
     memory for that run only.
   - The refresh token is never returned, logged, put in a span, event, error or Temporal history,
     or sent anywhere but Google's token endpoint.
   - Opening is refused while the `google_reads` kill switch is off. The `vault` switch doesn't
     cover it, so Paul can pause reads without pausing the vault.
   - A boundary test keeps the opening module inside `packages/gateways` (as for `vault/open.ts`).
4. **Disconnect.** It asks Google to revoke the grant (`https://oauth2.googleapis.com/revoke`),
   then deletes that grant's row (by its id, so a grant a reconnect saved meanwhile is left alone)
   and writes `disconnected`. A broken grant is revoked too. If Google doesn't answer, the row is
   deleted anyway, `revoke_failed` is written, and the page tells Paul to remove access in his
   Google account. **Reconnecting** first revokes and deletes the old grant the same way, then
   stores the new one, so no old refresh token stays live at Google: storing refuses while a grant
   is stored, so nothing can skip the revoke.
5. **A refused or widened refresh breaks the grant.** If Google answers `invalid_grant` (revoked,
   expired or the password changed), the grant is marked broken (`broken`), and reads stop. If
   its answer names any scope but exactly the two read scopes, Google is asked to revoke it at
   once and it is marked broken. An answer that lists no scopes is never used (a later run asks
   again). Today and Settings say "Reconnect Gmail and Calendar". Nothing retries a broken grant.
6. **Background reads.** While connected and on, the worker runs the inbox loop (`funnel inbox`'s
   steps) every 15 minutes and interview detection every hour. Each keeps its own switches,
   breakers, spend cap and dead letters. The worker loads the vault key for this.
   A proposed third use (relayed from Paul, 2026-12-03): **verification-email reads during account steps** (ADR-0039
   item 4). While a submission run creates, signs in to or resets an employer account, the
   verification catcher's window reads Gmail with this grant: read-only, for that window only,
   behind the `google_reads` switch and the `google` breaker (each Gmail read also behind the
   switch and the `gmail` breaker). The access token is swapped in `packages/gateways` as for the
   loops and held in memory only until the window ends, a wait fails or asks for a resend; it is never in Temporal's history. Nothing is written to
   Gmail. A code or link stays in the catcher's `VerificationSecret` and is never logged, stored or
   put in the feed (VER-005).

## Alternatives considered
- **Keep per-run consent (ADR-0014, #400):** nothing stored to leak, but Paul has to remember to
  run it. He decided against it on #566.
- **Store it in `vault_secret`:** reuses the table, but it is append-only, so Disconnect could
  never delete the sealed copy, and every opening would need a Gate decision, which a read every
  15 minutes doesn't have.
- **A web-application OAuth client with a hosted redirect:** needs a public redirect URL; the app
  runs on Paul's machine. The desktop client already allows loopback redirects.
- **One grant for reads and writes:** fewer consents, but a stolen grant could then write. Writes
  stay per run, through the Gate.

## Consequences
- + Replies, rejections and interview invites reach Northstar without Paul running anything.
- + Disconnect removes the sealed copy and asks Google to revoke it.
- − A stored grant exists. A copy of the database plus the master key file could read Paul's
  mail and calendar until he revokes it. The key file stays outside the database and the repo
  (ADR-0010).
- − The worker now loads the vault key, which only the API did before.
- − Paul creates and keeps a second Desktop OAuth client in his Google Cloud project (item 1).
- − While that project's OAuth app is in "Testing" status, Google expires refresh tokens after
  7 days, so the grant breaks weekly and Paul reconnects. Publishing the app (for his own account
  only) avoids that; it is his choice.
- − A deleted row can survive in database backups and Postgres's write-ahead log, so Disconnect's
  guarantee is only as good as Google's revoke, which is why the revoke comes first.
- − The tests that pin `access_type=online` stay true for the per-run flows (`funnel inbox`,
  `funnel interviews`, drafts, prep). The stored grant is a second, separate flow, not a change
  to them.
- Open question: whether Google's consent screen in Paul's project needs both scopes added
  (`calendar.events.readonly` is there for `funnel interviews`; `gmail.readonly` for
  `funnel inbox`). Nothing new is expected, but the first connect will show it.
