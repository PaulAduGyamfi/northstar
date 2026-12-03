# NS-319: Turn Northstar's features on and off in the app, not a settings file

Status: slice 1 in progress
Requirements: S1 (docs/00-vision.md), APPLY-007 (daily cap), UX-0xx plain words (#574)
Rules that apply: ADR-0035 (Proposed, this ticket), ADR-0012 (append-only), ADR-0002, ADR-0016,
`.claude/rules/worker.md`, `.claude/rules/db.md`, #574's UI standard

## Why
Paul tried the beta: nothing happened until he edited the apps' settings file and restarted
Northstar. "Find and apply to matching jobs" should be one switch in the app.

## Behavior
Slice 1 (this PR):
- `packages/domain/src/feature-settings.ts`: the catalog of every feature setting from the issue
  (key, environment name, on/off or a whole number with bounds, default), `parseFeatureValue`, and
  `effectiveFeature(stored, envValue)` (stored wins, else the environment, else the default).
  `LIVE_FEATURES` names the ones whose readers already read the database: slice 1 has
  `job_pipeline` and `queue_daily_cap`.
- `packages/db`: append-only `feature_setting` (migrations 0121–0122; one row per change of one key, a
  null value means "back to the default", CHECKs on key and value shape) with `setFeatureSetting`
  (the candidate's row lock, the same value stores nothing, `features.setting_changed` by `user`
  with the key and value only, feed "You turned on: …" / "You changed a setting") and
  `readFeatureSettings` (newest per key).
- The API: `GET /settings/features` (each live setting's effective value, whether Paul set it or
  it is the starting setting) and `POST /settings/features` (`{ key, value }`, value null resets),
  session only. A refusal is `400 invalid:<key>`, never a value.
- The web app: Settings → "How Northstar works" → "What Northstar does for you"
  (`/settings/features`), a big switch per live setting with what it does, what it costs and what
  it never does, and a number picker for the daily limit; "Go back to the starting setting" when
  Paul set one.
- The worker: the job pipeline's starter is always running; each pass reads the effective
  `job_pipeline` and `queue_daily_cap` (the environment values as defaults), so turning it on in
  the app needs no restart. Off, the pass does nothing, as before.

Slice 2 (sending applications, Paul's ask through the orchestrator):
- `apply_browser` joins `LIVE_FEATURES`; the page shows "Send applications you approved" with what
  it does, costs and never does, and one plain line that it also needs a web browser set up in the
  settings file (`WORKER_CHROMIUM_PATH` stays there: it names a program to run).
- The worker: `browserPool` (`src/browser-pool.ts`) reads the effective `apply_browser` every 30 s
  (`applyBrowserOn`, `src/features.ts`), creates the apply-browser pool's Worker while it is on and
  shuts it down while it is off; a failed read never starts it, three in a row stop a running one; the pool's own failure still
  ends the worker. No Chromium named means the pool never starts. Health's beat follows it.
- Unchanged: the Gate's checks, `auto_apply`, the submit activity and its gateway.
- `pnpm beta:check` reports sending from the app's setting and says when it can't run without
  Chromium.

Slice 3 (answer drafts):
- `answer_drafts` joins `LIVE_FEATURES`; the page shows "Draft answers to new questions" with what
  it does, that it uses paid AI (about 10 a day, the spend cap applies) and never sends or makes up
  anything, and one plain line that the Claude key stays in the settings file.
- The worker reads the effective `answer_drafts` (`answerDraftsOn`) each time a package stops,
  before reading any question; a failed read fails the step (the run's letter), never counts as on.
- The Claude key and caps are read whenever a real key is set (`config.draftingLlm`), so the step
  can be built while the file says off; no key means nothing is drafted.
- `pnpm beta:check` reports drafting from the app and says when it can't run without a key.

Slice 4 (the `funnel inbox` steps):
- `recruiter_extract`, `recruiter_replies` and `follow_up_nudges` join `LIVE_FEATURES`; the page
  shows "Grade emails from recruiters" (paid AI, up to 10 a check), "Draft replies to recruiters"
  and "Follow up when a company goes quiet", each saying it never sends or changes Gmail.
- `inboxSteps` (`packages/funnel`, `config.ts`) reads Paul's stored settings at the start of each
  `funnel inbox` run, before Gmail consent: stored wins, else the file's value, else off. A bad file
  value still stops the run naming the setting, and a failed read stops it too (never on).

Slice 5 (job embeddings, the last):
- `job_embeddings` and `duplicate_threshold` join `LIVE_FEATURES`; the API and page gain a `share`
  view (a whole number out of 100, or "Not chosen yet"); the page shows "Spot the same job posted
  twice" (paid AI from OpenAI, never merges a job, the key stays in the settings file, runs only
  with the jobs command) and "How alike two jobs must be" (no starting value; Northstar can't guess
  it yet).
- `embeddingSettings` (`packages/sources`, `embed-settings.ts`) reads Paul's stored settings at the
  start of each `jobs` command: stored wins, else the file's. On in the file without a key or
  threshold still stops the command by name; on only in the app without one prints one line and
  sends nothing (never stopping every `jobs` command). A failed read stops the command.

## Acceptance criteria
- [ ] A catalog test: every key has an environment name, a kind and a default; the db CHECK's key
      list equals the catalog's.
- [ ] `setFeatureSetting` stores a change, stores nothing for the same value, resets with null,
      refuses an unknown key or a bad value, and writes one event per change.
- [ ] The rows can't be updated, deleted or truncated.
- [ ] `GET/POST /settings/features` answer 401 without a session and refuse bad input by key.
- [ ] The starter pass reads the setting on each pass: stored on with the environment off runs;
      stored off with the environment on does nothing; the stored cap wins.
- [ ] `ensureLoops` starts the starter whatever the environment says.
- [ ] The page's words pass the plain-words test; screenshots at 390 and 1280.

Slice 2:
- [x] Turning sending on in the app starts the browser pool within one check, and off shuts it
      down, with no restart (`browser-pool.test.ts`).
- [x] A failed read never starts the pool; three in a row stop a running one; a good read in
      between resets the count.
- [x] A running pool's own failure ends the worker; a pool that ended on its own is started
      again on the next check while sending is on.
- [x] No Chromium named: the pool never starts, and `pnpm beta:check` says so.
- [x] Ctrl-C still ends the worker: when one pool ends, `runPools` stops the others
      (`run-pools.test.ts`).
- [x] Health's beat follows whether the pool runs (`heartbeat.test.ts`).
- [x] A relative `WORKER_CHROMIUM_PATH` is refused at start even while sending is off.
- [x] The page says what sending does, costs and never does, and that the browser is set up in
      the settings file; the plain-words and readability tests pass.
- [x] The Gate's checks, `auto_apply` and the submit activity are unchanged.

Slice 3:
- [x] Drafting follows the stored setting over the file's, read each time (`features.test.ts`).
- [x] No key: nothing is drafted and nothing is read; a failed setting read fails the step
      (`wiring.test.ts`).
- [x] The key and caps are read while the file says off; unset or the placeholder is no key
      (`config.test.ts`).
- [x] `pnpm beta:check` reports it from the app and names the missing key (`check.test.ts`).
- [x] The page's words and save messages pass the plain-words and readability tests.

Slice 4:
- [x] Each inbox step follows the stored setting over the file's; a bad file value still stops the
      run, and a failed read stops it before Gmail (`packages/funnel` `config.test.ts`).
- [x] The page's words and save messages pass the plain-words and readability tests.

Slice 5:
- [x] Embeddings follow the stored setting and threshold over the file's; on only in the app
      without a key or threshold sends nothing; the file's strict rules stay
      (`packages/sources` `embed-settings.test.ts`).
- [x] The API serves and checks the threshold in hundredths; the page offers 50 to 99.

## Failure modes
- The settings read fails in a starter pass: the attempt fails and retries (3 attempts, then the
  existing `pipeline.start` dead letter). It never falls back to "on".
- The database is down when Paul saves: the page says it couldn't save and to try again.

## Observability
`features.setting_changed` event and a fixed-word feed line; `features.setting_set` span with
the key and whether it saved.

## Out of scope
Kill switches (unchanged); secrets; the settings in the later slices above.

## Open questions
None. The issue's list is followed; `WORKER_BOARD_POLL` is left with agent 2's discovery work
(#561).
