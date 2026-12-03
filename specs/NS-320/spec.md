# NS-320: Connect Gmail and Calendar once, read them automatically

Status: slices 1–3 merged (#607, #612, #624); slice 4 in review
Issue: #566 (agent-filed, Parent: #493). Paul decided on the issue (2026-12-02): keep a long-lived
Google sign-in, stored encrypted, so Gmail and Calendar are read automatically.
Requirements: INB-001/002 (reading job mail), CAL-002 (interview detection), NFR-SEC-001 (tokens
encrypted at rest), NFR-SEC-002 (least privilege), RES-002/005/007; ADR-0040 (new, Proposed),
which supersedes ADR-0014 item 3 and ADR-0026's no-refresh-token rule for reads only. ADR-0010
(vault), ADR-0018 (sign-in), ADR-0035 (feature settings).
Rules that apply: `.claude/rules/gateways.md`, `.claude/rules/db.md`, `.claude/rules/worker.md`,
`.claude/rules/web.md`, AGENTS.md, NS-328's plain words for every page string

## Why
Today Paul runs `funnel inbox` and `funnel interviews` himself and clicks through Google's consent
every time. So replies and rejections reach the Inbox only when he remembers. He wants to connect
once and have Northstar read on its own.

## What stays the same
- Writes keep their own consent each run and go through the Gate: Gmail drafts (`gmail.compose`,
  `funnel drafts`) and prep blocks (`calendar.app.created`, `funnel prep`).
- The stored grant can only read: exactly `gmail.readonly` and `calendar.events.readonly`.
- `funnel inbox` and `funnel interviews` still work by hand, with their own per-run consent.

## Slices
1. **ADR-0040 and storage.** Migrations 0123–0124: `google_grant` holds the sealed refresh token,
   one row per candidate. Rows can be deleted, so "Disconnect deletes the sealed copy" is true.
   `google_grant_event` is append-only: `connected`, `disconnected`, `revoke_failed` and `broken`.
   Sealing and opening are in `packages/gateways` (the vault's envelope under its own domain,
   `northstar-google-grant:v1`, bound to the row id). It is opened only by `src/google/reads.ts`: `googleReadAccess` swaps it for an
   access token for one run, and `revokeGoogleGrant` revokes and deletes it. Never handed out.
   It is behind the new `google_reads` kill switch and needs no Gate decision, since it is
   read-only access Paul granted (the ADR records why). No caller yet.
2. **Connect and disconnect in the app.**
   - Settings → "Gmail and Calendar" has "Connect" and "Disconnect".
   - Connect: the API starts one consent for both scopes. It uses `access_type=offline` and
     `prompt=consent`, and sends Paul to Google with PKCE and a single-use `state` tied to his
     session. Google sends him back to `http://127.0.0.1:<api port>/auth/google/callback` (a
     loopback address, as the Desktop client allows).
   - The callback swaps the code for tokens inside the gateway. It refuses any grant that isn't
     exactly the two scopes. It seals the refresh token and stores it, drops the access token,
     then sends him back to the page.
   - Disconnect revokes the token at Google (`oauth2.googleapis.com/revoke`), then deletes the
     row. A failed revoke still deletes it, and says to remove access in his Google account.
   - Reconnect revokes and deletes the old grant first, then stores the new one.
   - It uses its own Desktop OAuth client, `GOOGLE_READS_OAUTH_CLIENT_ID` and `_SECRET` in the
     apps' settings file (ADR-0040 item 1). Unset, the page says it isn't set up yet.
3. **Background reads.**
   - While connected, the worker runs the inbox loop (the steps of `funnel inbox`, moved into an
     exported factory in `packages/funnel`) every 15 minutes.
   - It runs interview detection hourly. Each run swaps the refresh token for an access token
     held in memory for that run.
   - Each keeps its own switches, breakers and dead letters. A refused refresh (`invalid_grant`)
     marks the grant broken. It shows "Reconnect Gmail and Calendar" on Settings, and
     writes one `google.grant_broken` event.
   - The worker loads the vault key (`VAULT_MASTER_KEY_FILE`).
4. **Docs, Today and the setup check.** `pnpm beta:check` says whether Google is connected, and
   Today says "Reconnect Gmail and Calendar" when the grant broke. The runbook, AGENTS.md and
   README are updated.

## Slice 1 acceptance criteria
- [x] A second grant is refused while one is stored; wrong-size bytes are refused.
- [x] Disconnect deletes the sealed copy, and says so when Google didn't confirm.
- [x] A broken grant is never read again; connecting again clears it.
- [x] The access token prints `[redacted]`; the refresh token goes only to Google's endpoints.
- [x] A grant with any other scope, or `invalid_grant`, is marked broken and never used.
- [x] Paused or not connected, nothing is asked.
- [x] Boundary: only `src/google/` opens it; only packages/db's grant files read its table; no
      fetch-shaped port in `src/google/`.

## Slice 2 acceptance criteria
- [x] Connect needs Paul's session and gives a Google link for exactly the two scopes, with PKCE
      (S256), a random `state`, `access_type=offline` and `prompt=consent`, and never
      `include_granted_scopes`.
- [x] The callback works only once per `state`, only within 10 minutes, and only for a `state`
      the API issued; anything else stores nothing and sends Paul back with "try again".
- [x] The callback sends Paul back only to the web app's own Settings page, never a URL it was
      given.
- [x] The code is swapped inside `packages/gateways`, through the global `fetch`. A grant without
      a refresh token, or with any scope but exactly the two, stores nothing and is revoked at
      Google.
- [x] Reconnect revokes and deletes the old grant before storing the new one.
- [x] Disconnect revokes, then deletes, and says when Google didn't confirm.
- [x] No answer, span or redirect carries a token, code, `state` or verifier (tests check).
- [x] The page meets NS-328's words test: one main button, everyday words, no raw times.

## Slice 3 acceptance criteria
- [x] The worker reads the inbox every 15 minutes and interviews hourly, with the same code as
      `funnel inbox` and `funnel interviews` (`runInboxWith`, `runInterviewsWith`).
- [x] A pass asks nothing while `google_reads` is off, nothing is connected, the grant is broken,
      the `google` breaker is open, or the reads client or vault key isn't set; the inbox also
      waits for a Claude key. Pausing stops a pass under way at its next Gmail or Calendar read.
- [x] A stored grant the worker can't open is one `google.read_pass` letter a run
      (`grant_unreadable`), never a silent skip.
- [x] The token never reaches a workflow input, result or error: a failure leaves its error's
      class only (tests check).
- [x] Google's token endpoint has its own breaker, `google`: no answer, 429 and 5xx count, and a
      refused grant is Google answering.
- [x] A pass failing its 3 attempts is one `google.read_pass` dead letter per run, worded on
      Status.
- [x] One pass at a time per kind in a worker process.

## Slice 4 acceptance criteria
- [x] Today's checklist shows "Reconnect Gmail and Calendar" first, linking to Settings, only when
      a connected sign-in broke; never before Paul connects (connecting is optional).
- [x] `GET /setup` gives one more yes-or-no fact, `googleWorking`, and nothing else.
- [x] `pnpm beta:check` says whether the reads are set up and whether Gmail and Calendar are
      connected, not connected or broken, each with the page that fixes it, and never fails on it.
- [x] The runbook says how to connect once; the README and AGENTS.md say the worker reads on its
      own once connected.

## Acceptance criteria (each slice adds its own)
- [ ] The token never appears in a response, log, span, event, error or Temporal history (tests
      scan each).
- [ ] A grant with any other scope, or only one of the two, is refused and nothing is stored.
- [ ] Disconnect leaves no sealed row, even when Google's revoke fails.
- [ ] Replies and rejections show up in the Inbox without Paul running anything (worker test on
      fakes).

## Open questions
- The callback is a GET with no session (the session cookie is on the web app's own name, not
  127.0.0.1). It is checked by `state` alone, which only a signed-in Connect can issue. Slice 2
  lets an endpoint answer with a redirect to a path on the web origin, and nothing else.
- Changing a `.claude/agents` reviewer file is off limits to agents. The security reviewer's
  "refresh tokens in diffs" check stays, and this PR explains itself.
