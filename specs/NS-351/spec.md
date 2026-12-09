# NS-351: Autonomy presets, the board poll in the app, and loops on Status

Status: draft
Requirements: UX-013, UX-019, RES-013, OBS-002, SRC-012, APPLY-007
Rules that apply: ADR-0035 (amended here), ADR-0002, ADR-0007, ADR-0016, ADR-0038,
`.claude/rules/web.md`, `.claude/rules/worker.md`, `.claude/rules/db.md`

## Why
Paul (2026-12-09, #713, Parent #493) chose autonomy presets. Today "What Northstar does for you" is
a list of separate switches, so he has to know which ones work together. One choice should set how
much Northstar does on its own. Checking watched companies' job lists still needs a settings-file
edit and a restart (`WORKER_BOARD_POLL`), and nothing shows which background loops run, how often,
or when each last ran.

## Behavior
**Slice 1: the board poll in the app.**
- A new feature setting, `board_poll` ("Check company job lists for new jobs", listed first), on the
  `WORKER_BOARD_POLL` starting setting, is added to `FEATURE_SPECS` and `LIVE_FEATURES`.
- The database's CHECK on `feature_setting.key` gains `board_poll` (a migration).
- The worker always runs the board-poll loop and reads the effective setting on every pass, as the
  job pipeline's starter does: off, a pass reads and writes nothing. No restart is needed.
- The `ALERT_*` defaults are read at start whatever the setting. A bad value no longer stops the
  worker: the pass still polls and scores and skips alerts, and the worker's start log names the
  setting (never its value).
- `pnpm beta:check` reports the app's setting.

**Slice 2: autonomy presets.**
- `AUTONOMY_PRESETS` in `packages/domain` (`autonomy-presets.ts`, `PRESET_VALUES`) lists three presets, each a full set of values for the
  settings it governs:
  - **Observe & draft:** watch companies, prepare applications and draft answers and replies, all
    waiting for Paul's OK. Nothing is sent.
  - **Assisted apply:** the same, and Northstar sends an application once Paul approves it, or a rule he set in
    "Send applications for me" does.
  - **High throughput:** the same, with the daily limit raised to APPLY-007's 25.
- `presetOf(values)` names the preset the effective values match, else "Custom".
- The API's `POST /settings/features/preset` (session only) stores every value of the chosen
  preset in one transaction (`setFeaturePreset`), each as its own `features.setting_changed`
  event, and adds one `features.preset_chosen` event (the preset's key and how many settings changed).
- "What Northstar does for you" opens with the mode picker: three cards, the current one marked,
  or "Custom" when a setting was changed after. The separate settings stay below, unchanged.
- Embeddings and their threshold are never touched by a preset: they need a key and a measured
  threshold.
- The auto-approve rule ("Send applications for me"), the Gate, `auto_apply` and every kill switch
  are unchanged. No preset approves anything.

**Slice 3: every loop on Status.**
- Each long-running loop records its last pass in a state table, `worker_loop_pass`: one row per
  candidate and loop, holding the time and the outcome (`ran`, `off` or `failed`), like
  `worker_heartbeat`.
- The loops are the stale-claim sweep, the decision relay, the handoff notifier, the board poll,
  the job pipeline's starter, the Gmail and Calendar reads and (NS-355) the hourly prep planning:
  `WORKER_LOOPS` and `LOOP_SPECS` in `packages/domain` (`worker-loops.ts`), a worker test holding
  each loop's minutes equal to its workflow's own interval.
- The API's `GET /system/loops` (session only, read-only, `apps/api/src/loops.ts`) lists each
  loop: how often it runs, the setting it reads with its value in effect, and its last pass
  (outcome and minutes ago on the database's clock). Either read failing is `503`, never a guess.
- Status shows them under "What runs in the background", in words. "Never yet" shows for a loop
  that hasn't run.

## Acceptance criteria
- [ ] Slice 1:
  - The catalog test, the migration test (the CHECK equals `FEATURE_KEYS`) and a worker test show
    a pass that does nothing while `board_poll` is off and polls once it is on, with no restart.
  - A bad `ALERT_*` default skips alerts only.
- [ ] Slice 2:
  - `presetOf` tests: each preset's own values name it, and any change after reads "Custom".
  - The API stores a whole preset atomically: a refused value stores nothing.
  - The page test shows the three cards, the marked one and "Custom".
- [ ] Slice 3:
  - Each loop records one row per pass (a test per loop's pass).
  - `GET /system/loops` answers words-ready fields, and Status renders them.
  - A loop with no row reads "Never yet".
- [ ] The ADR-0035 amendment records the presets and the board poll setting.
- [ ] Readability and plain words pass on every new string.
- [ ] No sideways scroll at 320 and 390.
- [ ] Before and after screenshots of Settings and Status.

## Failure modes
- **The database can't be read:**
  - The board poll pass does nothing that pass, and a pass failing its attempts is still a
    `jobs.poll` dead letter.
  - The preset picker says it can't be read, with Try again.
  - Status says the loop list can't be read; it never claims a loop is off.
- **A preset's store fails part-way:** nothing is stored, since it is one transaction.
- **A loop's pass record fails:** the pass itself is unaffected (logged by class), and Status shows
  the older time.

## Observability
- `features.setting_changed` per value, and `features.preset_chosen` (the preset key) with a
  fixed-word feed line ("You chose Assisted apply").
- The board poll's pass span carries `northstar.board_poll.on` and why alerts were skipped.
- Each loop pass upserts its `worker_loop_pass` row.

## Out of scope
- Changing what any feature does.
- The auto-approve rule, the Gate, kill switches and `auto_apply`.
- Embeddings presets.
- Restarting a loop from Status.

## Open questions
- Each preset's exact values are an agent's proposal (recorded in the PR under "Decisions made
  without Paul"). The ADR amendment lists them so Paul can change them.
