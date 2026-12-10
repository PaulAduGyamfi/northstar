# NS-382: find new company job lists through the public web index from the worker

Issue #803 (Parent #794). Requirements: SRC-012…016 (freshness, sourcing), RES-007 (dead letters),
OBS-001. ADRs: ADR-0015 (board polling), ADR-0035 (feature settings), ADR-0007.

## Why

Paul decided on 2026-12-10 (#794, sourcing item): turn on finding new company job lists through
the public web index (Common Crawl seeding, NS-330), up to 100 a day. Today it runs only as
`jobs discover` with `DISCOVERY_SEED=on` in the settings file, which Paul would have to edit and
run by hand.

## What changes

1. **Setting.** A new feature setting `discovery_seed` ("Find new companies through a public web
   index"), a switch, **on by default** (Paul's choice). `DISCOVERY_SEED` stays its starting setting
   (`off` there turns it off until Paul turns it on in the app). It is a live setting shown on
   "What Northstar does for you". It is not part of the autonomy presets: like embeddings, it is
   about where jobs come from, not how much Northstar does for Paul.
   - A switch's default may now be `true` (`FeatureSpec`); every other switch stays `false`.
2. **Database (migration 0142).** `feature_setting_key_known` and `worker_loop_pass_loop_known`
   gain `discovery_seed`. Nothing else changes.
3. **Worker loop.** `discoverySeedWorkflow` on `pipeline`, a pass a day (1,440 minutes), started by
   `ensureLoops` always, like the board poll. Each pass:
   - reads the setting (stored, else `DISCOVERY_SEED`, else on); a read that fails retries the
     pass and never counts as on; off, the pass does nothing;
   - runs `seedBoards` with the same ports `jobs discover` binds (the
     `source:discovery` switch, `source:commoncrawl`, each ATS's switch and found-boards breaker,
     `SEED_DAILY_CAP` shared with discovery from postings, `SEED_CHECKS_PER_RUN`);
   - heartbeats while it runs; one pass at a time per candidate in the process;
   - answers counts and a status code only (never a board, company or URL).
   A pass failing its 3 attempts is one `jobs.discover` dead letter for that pass (a run lasts
   about 100 days, so one per run would hide later failures). The loop is
   listed under "What runs in the background" (`WORKER_LOOPS`: `discovery_seed`, daily, setting
   `discovery_seed`). Paused (`source:discovery` off), seeding reads nothing and the pass reads as
   off on Status; no titles or an index that can't be read is a pass that ran.
4. **`seedBoards` (from review).** It asks `source:discovery`, and its caller's optional
   `stillOn` (the worker binds Paul's setting), before each board, so a pause stops a run under
   way (`pausedMidRun`, the rest left for a later run; `jobs discover` prints a line). Its caps,
   matching and other checks are unchanged.
5. **A mistyped `DISCOVERY_SEED`** (anything but `on` or `off`) stops the worker at start, naming
   it: the switch is on by default, so a typo would otherwise read as on.
6. **Unchanged.** `jobs discover` keeps reading `DISCOVERY_SEED` only.

## Acceptance

- With the worker running and nothing edited, a pass seeds boards (a test with a fake seeder).
- Paul's setting off, or `DISCOVERY_SEED=off` with nothing stored, and the pass reads nothing.
- A paused `source:discovery` is an `off` pass (seeding's own check, already tested in
  `packages/sources`).
- A failing pass becomes one `jobs.discover` letter for that pass.
- Pausing, or turning the setting off, stops a run before its next board.
- The loop's minutes equal the workflow's default (the existing worker test).
- `checks` green.

## Out of scope

- Moving seeding onto a `sourcing` queue.
- Changing seeding's caps or its matching.
- The API's own reading of `DISCOVERY_SEED`: with a typo, Settings may show "on" while the worker
  refuses to start. NS-398 (#842) revisits every default.

## Decisions made without Paul (ADR-0016)

- A schema change: migration 0142 widens two CHECKs (the orchestrator gave this lane 0142).
- `discovery_seed` defaults on, the first switch to do so, per Paul's decision on #794.
- The domain test "every switch defaults off" is narrowed to every switch but `discovery_seed`,
  with a new test that it defaults on: Paul's words on #803 (2026-12-10), "Must be on we want the
  system working fully".
- Files outside the first plan, from review: `packages/sources` (`seed.ts`, `discover-cli.ts`)
  for the per-board pause check, and the worker's `config.ts` for refusing a bad value.
