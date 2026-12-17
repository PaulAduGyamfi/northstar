# History: The stored Google grants

Moved word for word from AGENTS.md by NS-471. This is what each ticket built, in the
order it was written. The rules agents follow are in AGENTS.md; where this file and
AGENTS.md disagree, AGENTS.md and the code win.

- The stored read-only Google grant (NS-320, #566, ADR-0040, Proposed), slice 1: storage and its
  use (its callers: the API's connect routes, slice 2, and the worker's reads, slice 3). In `packages/db` (migrations 0123–0124, `google-grant-schema.ts`,
  `google-grant-write.ts`):
  - `google_grant` holds one sealed refresh token per candidate: the vault's envelope under its own
    domain (`northstar-google-grant:v1`, a `SealDomain` in `src/vault/seal.ts`) and bound to the
    row id the caller makes, so it never opens as a tenant password or from another row. It is not
    append-only, so Disconnect really deletes the copy; a trigger refuses every update and
    truncate, so insert and delete are its only writes.
  - Append-only `google_grant_event` keeps `connected`, `disconnected`, `revoke_failed` and
    `broken`, each with a fixed-word feed line (`google.*`).
  - `saveGoogleGrant` refuses while a grant is stored (`already_connected`), so a reconnect must
    revoke and delete the old one first; `deleteGoogleGrant` deletes one grant by its id;
    `markGoogleGrantBroken`
    marks the current grant once, and a broken grant is never read again (connecting again makes a
    new one); `readGoogleGrantStatus` gives no bytes; `readSealedGoogleGrant` is for the opening
    module only.

  In `packages/gateways`, `src/vault/google-grant.ts` seals and opens it (not exported), and
  `src/google/reads.ts` is its only user:
  - `googleReadAccess` swaps the grant for a short-lived access token (`GoogleReadToken`, which
    prints `[redacted]`) at Google's token endpoint, through the global `fetch`.
  - It asks nothing while the new `google_reads` kill switch is off (a migration widens
    `SUBSYSTEM_PATTERN`; listed as not built until the worker loops arrive).
  - It marks the grant broken on `invalid_grant`. When Google's answer names any scope but exactly
    `gmail.readonly` and `calendar.events.readonly`, it asks Google to revoke it at once and marks
    it broken; an answer listing no scopes is never used.
  - `revokeGoogleGrant` asks Google to revoke (a broken grant too, through its own
    `readSealedForRevoke` port), then deletes that grant's sealed copy either way.

  ADR-0040 gives the grant its own Desktop OAuth client, so it can never pick up write
  scopes, and a reconnect revokes the old grant first.

  Since slice 2 Paul connects and disconnects in the app, Account → How Northstar works → "Gmail and Calendar"
  (`/settings/google`, `apps/web/src/google-connect.ts`):
  - The client is `GOOGLE_READS_OAUTH_CLIENT_ID` / `_SECRET` in `.env.app`
    (`loadGoogleReadsClient`, `apps/api/src/config.ts`). Unset, or without
    `VAULT_MASTER_KEY_FILE`, the page says it isn't set up.
  - `POST /settings/google/connect` (session only, `apps/api/src/google-connect.ts`) first revokes
    and deletes any stored grant, and stops with `409 revoke_failed` when Google didn't confirm.
    It then keeps a random `state` (its SHA-256) and a PKCE verifier in memory for 10 minutes,
    one at a time (a newer Connect ends the earlier link, so two can't revoke each other's grant).
    It answers the consent link from `googleConsentUrl`
    (`packages/gateways`, `src/google/connect.ts`): exactly the two scopes, `access_type=offline`,
    `prompt=consent`, never `include_granted_scopes`.
  - Google returns the browser to the API's own `GET /auth/google/callback` on
    `127.0.0.1:<port>`. It has no session (the cookie is on the web app's name), so it is checked
    by the `state` alone, once. `finishGoogleConnect` swaps the code inside the gateway, through
    the global `fetch`. A grant of any other scope, or without a refresh token, is revoked and
    nothing is stored. Otherwise the token is sealed for a new id and saved; a save refused
    meanwhile, or one that throws, is revoked.
  - The callback answers a 303 to `/settings/google?result=<code>`, a fixed code the page words.
    An endpoint's `redirect` (`endpoint.ts`) sends only a GET, and only to a plain path on the
    web origin (`WEB_PATH`, `server.ts`), with `referrer-policy: no-referrer`.
  - `POST /settings/google/disconnect` runs `revokeGoogleGrant` and says when Google didn't
    confirm.

  Since slice 3 the worker reads with it on its own:
  - `googleReadsWorkflow` (`apps/worker/src/workflows/google-reads.ts`, on `pipeline`, as for the
    board poll) has one run per kind: `google-reads-inbox` every 15 minutes and
    `google-reads-interviews` hourly. Each continues as new after 100 passes.
  - Each pass runs `readGoogle` (`src/activities/google-reads.ts`, ports in `googleReadsPorts`,
    `wiring.ts`). It reads the master key from its file for that pass and swaps the grant through
    `googleReadAccess`, behind the `google_reads` switch and the new `google` breaker on Google's
    token endpoint (no answer, 429 and 5xx count).
  - It then runs `funnel inbox`'s steps or interview detection with that token. They are now
    `runInboxWith` and `runInterviewsWith` in `packages/funnel`: the same code the commands run,
    with Paul's inbox step settings read each pass.
  - Paused, not connected, broken, held back or not set up, a pass asks nothing. Pausing also
    stops a pass under way: each Gmail and Calendar read asks `google_reads` first
    (`pausableReads`, `wiring.ts`).
  - A failure leaves only its error's class, on the pass's `google.read_pass` span too. A pass
    failing its 3 attempts is a `google.read_pass` dead letter, and so is a stored grant this
    worker can't open (`grant_unreadable`: its vault key isn't the API's), once per run.
  - Since NS-357 (slice 1) a read Google refused (`isGoogleRefusal`, `packages/inbox`: a 400, 404
    or a 403 that isn't a rate limit, marked where the shared GET throws it; never a 401, which a
    fresh access token may clear) is a permanent error (`permanentReason`,
    `apps/worker/src/permanent.ts`, which also names a non-retryable `LlmTransportError` for later
    slices, and since slice 2 a permanent `FetchRefused`, `fetch_refused`, which the job pipeline's
    form read takes as an unreadable form, never a thrown failure or a letter). The reads activity throws only Google's as a non-retryable `PermanentFailure`, so it is
    tried once, and the workflow records its own letter, `<what>_refused` (one try, once per run),
    that says retrying won't help (`isPermanentFailure`, `src/workflows/permanent-failure.ts`).
  - Since NS-375 the inbox pass keeps the run's report: each step that stopped partway by a fault
    (`inboxStops`: a stopped poll, a future cursor, a database failure in the status step, and the
    like) is one `google.read_pass` letter a step a UTC day (`inbox_<step>_stopped`), the pass
    answers `stopped` and Status reads it as trouble; Gmail or Claude not answering is in
    `stopped` too but makes no letter (their breakers show it); a step held back on purpose
    (`HeldBack`, recruiter reading off) answers `heldBack` and makes no letter.
  - Since the robustness pass of 2026-12-10 (#794) a refusal no breaker counts is lettered too:
    `stopName` (`packages/funnel`) names Gmail refusing the account (a 403 Google marked as a
    refusal) `GmailRefused` and Claude refusing the request (a non-retryable `LlmTransportError`,
    such as a wrong key) `LlmRefused`. And the interviews pass keeps detection's report
    (`interviewStops`): its stop is a `detect` step (`interviews_detect_stopped`), detection now
    naming a refused Calendar read (`read_refused`) and an unreadable applications list
    (`candidates`) apart; Calendar not answering (`read`) is an outage the `calendar` breaker shows,
    and a read held back on purpose (`held_back`) makes no letter, as an inbox step's `HeldBack`.
  - `loadWorkerConfig` reads `googleReads`: the reads client (`loadGoogleReadsClient`, now in
    `packages/domain`, shared with the API) and `VAULT_MASTER_KEY_FILE`.
  - `ensureLoops` starts interviews and the inbox while both are set. Since NS-374 item 38 the
    inbox needs no Claude key: without one it still links, rule-sorts, moves statuses and files
    nudges. Mail only the model could sort is counted as `needsModel` (`NeedsModel`,
    `packages/inbox`) and waits unsorted, with no letter and no slot in the batch (a run looks at
    up to `MAX_CLASSIFY_EXAMINE`, 100). The pass's span shows the sorting step held back, and
    grading is off.
  - `@northstar/worker` now depends on `@northstar/funnel` and `@northstar/inbox`.
  - `google_reads` is off the not-built lists, so Status shows its switch.

  Since slice 4 Paul sees when it needs him: `readSetupFacts` gives `googleWorking` (false only
  when a stored grant is broken), `GET /setup` passes it on, and Activity's checklist puts "Reconnect
  Gmail and Calendar" first (`apps/web/src/setup.ts`, a link to `/settings/google`).
  Since NS-360 (slice 1) Status shows it too: `readSystemHealth` reads `readGoogleGrantStatus` and
  `systemHealth` adds a `google:grant` part of kind `connection` ("Gmail and Calendar"): healthy
  while connected, down once broken ("Needs reconnecting" on Status, linking to Account), and no
  part before Paul connects (connecting is his choice). Activity's main button is "Reconnect Gmail and
  Calendar" when that is the first thing left to set up (`todayMain`'s `firstSetup`), with why
  under it (`mainNote`). Since slice 2 (migration 0134) the browser pool's beat also carries a
  readiness code (`worker_heartbeat.readiness`, `WORKER_READINESS` in `packages/domain`, a CHECK
  allowing it on the `apply-browser` row only): `no_browser` when sending is on but no Chromium is
  named (the pool's `no_chromium` state), `headless_shell` when `WORKER_CHROMIUM_PATH` names
  Playwright's headless shell (`browserReadiness`, `apps/worker/src/heartbeat.ts`, through
  `isHeadlessShell`: the path's text only, never the path itself). `systemHealth` shows the
  first as down and the second as degraded on `worker:apply-browser`, of kind `setup`; Status reads
  "Needs setting up" with words pointing to "Turning things on" in the setup guide (`inGuide`), the
  first linking to "What Northstar does for you", and Activity's main button is "Set up sending"
  (`todayMain`'s `sendingBlocked`) once nothing is left to set up.
  Since NS-367 (migration 0140) two more codes say the pool isn't running while sending may be
  on: `start_failed` (creating the pool threw; the next check tries again) and
  `setting_unreadable` (three failed reads of the setting in a row, with or without a running
  pool, which still stops; the next good read clears it). `systemHealth` shows each as down, of
  kind `worker`, never "Turned off", with `cause` (`POOL_STOP_CAUSES`), which `GET /system/health`
  passes on and Status words (`START_FAILED_MEANING`, linking to "What Northstar does for you";
  `SETTING_UNREADABLE_MEANING`, no link) without matching the reason's text.
  `pnpm beta:check` says whether the reads are set up (the client and `VAULT_MASTER_KEY_FILE`, names
  only) and whether Gmail and Calendar are connected, not connected or broken
  (`readGoogleGrantStatus`), each with the page that fixes it; never a value. The runbook's
  "Turning things on" step 5 says how to connect.

  A boundary test (`src/vault/boundary.test.ts`) keeps the opening in `src/google/`, the table in
  `packages/db`'s grant files, and any fetch-shaped port out of `src/google/`.

  Since NS-322 (slice 5b, ADR-0040 item 6's proposed third use, relayed from Paul on 2026-12-03 for
  him to confirm) the grant also serves
  verification-email reads during account steps. The Apply Gateway's port is `VerificationPort`
  (`packages/gateways`, `src/apply/accounts/verification.ts`): `open` before the step that makes the
  site send the email, `wait` after it, for `sign_up`, `sign_in` and `password_reset` only. The
  worker's `createVerificationPort` (`apps/worker/src/verification-port.ts`) binds it:
  - `open` swaps the grant first (`googleReadAccess`, behind `google_reads` and the `google`
    breaker); when reads are paused, not connected, broken or held back it opens no window and
    says why.
  - `wait` runs `pollWindow` over the stored catcher with a Gmail reader the port builds itself
    for that token (each read through `pausableReads` and the `gmail` breaker), and answers `verified` (the catcher's secret),
    `needs_human` (with `no_email` after the one resend), `resend`, `closed` or `unavailable` (also when reads were paused or held back during the wait:
    never a resend nobody could read; since NS-428 also when every Gmail read failed and no mail was
    offered, `pollWindow`'s `offered` and `readsOk`, so a refused or expired token never reads as "no email").
  - The token is held in memory per window and dropped when the window ends, asks for a resend or
    a wait fails, or its end passes with no wait; at most `MAX_HELD_TOKENS` (8) are held;
    a `verification.wait` span carries the window id, outcome and reason only.
  Since NS-322 slice 3d-2b the account steps bind it (`accountStepsPorts`), and since NS-391 slice
  3d-2 an Oracle package's code sign-in (`oracleStepsPorts`), with the same port and `pick`.
  Since NS-194 (#164, VER-003) an email with several codes or links is put to the
  `verification-extract` route before it goes to Paul: the port's optional `pick` gives each
  candidate its own `modelPick` (`verificationPickPort`, `wiring.ts`), through one Claude gateway
  per candidate behind `agent:verification-extract`, the `anthropic` breaker and the spend cap
  (priority `fresh`), bound only with a Claude key (`config.draftingLlm`). On by default with no
  setting or migration: Status always offers its switch (`FIXED`, `apps/web/src/system.ts`). The model answers an index only; the
  catcher keeps the code or link, a picked link still passes `checkLink`, and a refusal, held-back
  call or error is the same `ambiguous_content` handoff as before. Nothing about the code is
  stored or logged (only the route and its cost reach `llm_spend`).

- The stored Google write grant (NS-415, #982, ADR-0052, Proposed; Paul's "Yes" of 2026-12-10),
  slice 1: storage and the gateway. It is the read grant's twin and never mixed with it:
  - **Storage.** `google_write_grant` and append-only `google_write_grant_event` (`packages/db`,
    `google-write-grant-schema.ts`, `google-write-grant-write.ts`, migration 0157: insert and delete
    only, feed lines `google.write_*`, the row id only).
  - **Scopes.** Exactly `gmail.compose` and `calendar.app.created` (`GOOGLE_WRITE_SCOPES`).
  - **Seal and client.** Its own seal domain (`northstar-google-write-grant:v1`) and its own OAuth
    client (`GOOGLE_WRITES_OAUTH_CLIENT_*`, wired with the connect slice).
  - **The gateway.** `src/google/writes.ts`: `googleWriteConsentUrl`, `finishGoogleWriteConnect`,
    `googleWriteAccess` behind the new `google_writes` kill switch and the `google` breaker, and
    `revokeGoogleWriteGrant`.
  - **The writers' tokens.** The access token is unwrapped only by `storedComposeAccess`
    (`src/mail/stored.ts`) and `storedCalendarAccess` (`src/calendar/stored.ts`), straight into
    `GmailComposeAccess` and `CalendarWriteAccess`, so `writeReplyDraft` and `writePrepPlan` keep
    every check and no caller holds a raw token.
  - **Boundaries.** The boundary test keeps the opening, the table and the raw token to those
    files, and the read path (`src/google/reads.ts`, `connect.ts`, the worker's read loop) from
    naming any of it.
  - **The switch pattern.** Migration 0157 also adds `google_writes`, `gmail_drafts` and
    `calendar_writes` to the kill switches' pattern and CHECK. The last two were named in code but
    refused, so `funnel drafts` couldn't ask its switch.
  - **Connecting (slice 2).** Account → How Northstar works → "Gmail and Calendar" has a second card, "Drafts and prep
    time" (`writeView`, `src/google-connect.ts`; the same `GoogleControls` with `grant="write"`),
    which says it never sends. The API serves it with the read grant's own endpoints on
    `WRITE_ROUTES` (`apps/api/src/google-connect.ts`): `GET /settings/google/writes`,
    `POST /settings/google/writes/connect|disconnect` (session only; a reconnect revokes first) and
    its own callback `/auth/google/writes/callback` with its own pending store, answering
    `/settings/google?writes=<code>`. Its client is `GOOGLE_WRITES_OAUTH_CLIENT_*`
    (`loadGoogleWritesClient`, `packages/domain`), refused when it is the reads or per-run client.
    Since NS-428 its `GET` also answers `waiting` (approved replies and prep plans, by the write
    loops' own readers; null when the count fails), and the card says what Paul approved that waits
    until he allows it (`waitingLines`).
  - **The worker's loops (slice 3).** `googleWritesWorkflow` (`apps/worker/src/workflows/google-writes.ts`,
    on `pipeline`, every 5 minutes, one run per kind, `gmail_drafts` and `prep_writes`, started by
    `ensureLoops` only while the writes client and the vault key are set) runs `writeGoogle`
    (`src/activities/google-writes.ts`, ports `googleWritesPorts` in `wiring.ts`): `funnel drafts`'
    `runDrafts` and `funnel prep`'s write half, now `writePrep`, over the same stored records
    (`storedDraftsDeps`, `storedPrepWriteDeps`, `draftWriterPorts`, `prepWriterPorts`,
    `packages/funnel`, `write-ports.ts`, which the commands use too). Consent is the stored grant,
    swapped only when something approved waits (`storedComposeAccess`, `storedCalendarAccess`), so
    the claims, idempotency and letters are the commands' own. A pass answers counts only. A grant
    that is paused, not connected or held back reads off with no letter. Google stopping it or
    refusing its client is one `google.write_pass` letter a kind a UTC day, one the worker can't
    open is one a run, and so is a pass failing its 3 attempts. Status lists both loops (migration
    0159 widens `worker_loop_pass`'s CHECK) and always offers the `google_writes`, `gmail_drafts` and
    `calendar_writes` switches. Nothing is ever sent.
