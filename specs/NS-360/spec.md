# NS-360: Status shows Google and browser readiness

Status: in progress (slice 2)
Issue: #722 (agent-filed, Parent: #493)
Requirements: RES-013 (health in plain words), OBS-002, UX-013
Rules that apply: ADR-0007, ADR-0040, ADR-0042, `.claude/rules/web.md`, `.claude/rules/db.md`,
`.claude/rules/worker.md`

## Why
Status shows breakers, safety switches, job boards and the worker's heartbeats, but not whether
the two things Paul sets up by hand are ready: the stored Gmail and Calendar sign-in (NS-320) and
the browser that sends applications (`WORKER_CHROMIUM_PATH`). A broken sign-in shows only as a
setup item on Today, and a missing or headless browser only in `pnpm beta:check`. Paul should see
both on Status, and Today's one main button should take him straight to the fix.

## Behavior
**Slice 1 (no schema change): the Google sign-in.**
- `systemHealth` (`packages/domain`) takes the stored grant's state and adds one part,
  `google:grant` of a new kind `connection`:
  - connected: healthy, "Connected";
  - broken: down, "Google stopped letting Northstar read your Gmail and Calendar. Connect them again in Settings";
  - not connected: no part. Connecting is Paul's choice, and a healthy part would list it among
    the working parts (the issue asked for three states; this is the one decision against it).
- `readSystemHealth` (`packages/db`) reads it through `readGoogleGrantStatus`. A grant read that
  fails fails the health read, as the other reads do.
- The part is named "Gmail and Calendar" (`PARTS` in `packages/domain`'s `part-names.ts` and its
  copy in the web app). The API's and web app's health schemas take the new kind.
- On Status a broken connection reads "Needs reconnecting", with what it means and a link to
  Settings, "Gmail and Calendar". A connected one sits with the working parts; one never connected isn't listed.
- Today: when the first thing left to set up is a broken Gmail and Calendar sign-in,
  `todayMain` gives "Reconnect Gmail and Calendar" (to `/settings/google`), and its row in
  "Needs your attention" says why (`mainNote`, which also gives who waits under Review).

**Slice 2 (a migration, after #731 lands its migration 0132): the browser.**
- The worker's `apply-browser` heartbeat also carries a readiness code (a nullable column on
  `worker_heartbeat`, CHECK-listed): `no_browser` when sending is on but no Chromium is named
  (the pool's `no_chromium` state), `headless_shell` when `WORKER_CHROMIUM_PATH` names
  Playwright's headless shell (`isHeadlessShell`, the path's text only), else null. The web app
  needs no file access.
- `systemHealth` shows `no_browser` as down and `headless_shell` as degraded on
  `worker:apply-browser`, with words that point to the setup guide (`inGuide`).
- Today's "Up next" points to the guide when sending is on and can't run.
- As built: both codes are a part of a new kind, `setup` (a setting Paul changes), so Status reads
  "Needs setting up" rather than "Not running". A worker gone quiet still reads as not running,
  whatever its last code; a pool turned off with a headless shell named reads as turned off (only
  sending needs the browser). Today's button is "Set up sending" (to Status), after anything left
  to set up and before handoffs and approvals, with why under it naming the guide's section.

## Acceptance criteria
- [x] Slice 1: `systemHealth` gives each grant state its health and words (tests).
- [x] Slice 1: `readSystemHealth` includes the grant part (test on PGlite).
- [x] Slice 1: the API passes the `connection` kind; Status words a broken connection with a link
      to Settings (tests); part names stay in parity.
- [x] Slice 1: Today's main button is "Reconnect Gmail and Calendar" when that is what's left
      first (test).
- [x] Slice 2: the heartbeat's readiness code is stored, read and shown (tests).
- [x] Plain-words, readability and phone tests pass; AGENTS.md and rules describe it.

## Failure modes
A grant that can't be read fails the health read as a whole, as a breaker or switch read does, and
Status shows its can't-read line. Health never reads the grant's bytes, only its status. In slice 2
a worker that never beats leaves no readiness code, so the part reads as it does today.

## Observability
No new events. The `health.read` span keeps counts only.

## Out of scope
Checking that the browser binary actually runs (the worker already checks it is executable at
start). Fixing anything from Status: it links to the page that fixes it.

## Open questions
None.
