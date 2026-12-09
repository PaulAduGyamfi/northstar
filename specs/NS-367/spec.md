# NS-367: Status shows sending as stopped when its pool can't start or its setting can't be read

Status: approved (autonomous lane, ADR-0016)
Requirements: RES-013, OBS-002
Rules that apply: ADR-0007 (fail small), ADR-0035 (feature settings), `.claude/rules/worker.md`,
`.claude/rules/db.md`, `.claude/rules/web.md`. Parent: #752 (found by the security review of #751,
NS-360 slice 2).

## Why
Status can read "Turned off in Northstar's settings" (healthy) for the sending pool while sending is
on and nothing can be sent. Two cases:

1. **The pool can't start.** A browser is named, but creating the apply-browser Worker keeps
   throwing. `browserPool` reports the error and stays not running, its state is never set, so the
   beat says `enabled: false` with no readiness code.
2. **The setting can't be read.** Three failed reads in a row stop a running pool, which reports
   `off` (fail closed). Paul's stored setting may still be on.

Nothing is sent wrongly in either case. But Status reads fine when sending can't happen, which is
what NS-360 set out to stop.

## Behavior
- `browserPool` (`apps/worker/src/browser-pool.ts`) has two more states:
  - `start_failed`: creating the pool threw while the setting is on. The next check tries again,
    and a pool that starts reports `running`.
  - `setting_unreadable`: the setting couldn't be read for `MAX_FAILED_READS` checks in a row. It
    still stops a running pool (fail closed, unchanged), and also reports this state when no pool
    was running, since Northstar can't tell whether sending is on. The next good read reports
    `running` or `off` as usual.
- `browserReadiness` (`heartbeat.ts`) maps them to readiness codes `start_failed` and
  `setting_unreadable`. `WORKER_READINESS` (`packages/domain`) lists them.
- Migration 0140 widens `worker_heartbeat_readiness_known` to the four codes (still apply-browser
  only). `readWorkerHeartbeats` already drops a code it doesn't know.
- `systemHealth`'s `fromWorker` shows each as `down`, of kind `worker`, ahead of "Turned off" and
  after the stale check, so a worker gone quiet still says "Not running: last seen …". Each part
  carries `cause` (the code) so the web app can word it without matching the reason's text:
  - start_failed: "Sending applications is on, but its browser won't start"
  - setting_unreadable: "Northstar can't read whether sending is on, so it stopped sending"
- The API's `GET /system/health` passes `cause` on (optional, the two codes only).
- The Status page words each (`meaningOf`, `apps/web/src/health.ts`):
  - start_failed: the worker can't start its browser; the window where Paul started Northstar says why, and `pnpm beta:check`
    checks the settings. Link: "What Northstar does for you", where sending can be turned off.
  - setting_unreadable: Northstar can't read its settings from the database, so sending stopped
    for now; it starts again once they can be read. No link.

## Acceptance criteria
- [x] A pool whose create throws while the setting is on reports `start_failed`, then `running`
      once a later create succeeds (browser-pool test).
- [x] Three failed reads report `setting_unreadable`, with or without a running pool; a running
      pool is still stopped; the next good read reports `running` or `off` (browser-pool test).
- [x] `browserReadiness` maps both states (heartbeat test).
- [x] The database accepts both codes on the apply-browser row and refuses them on `pipeline`
      (db test on PGlite with the migration).
- [x] `systemHealth` shows each as down with its words and `cause`, and a stale beat as not
      running (domain test).
- [x] The API passes `cause` through, and the Status page words each with its link or none (api
      and web tests). Plain-words and readability tests still pass.

## Failure modes
- Database down: beats fail and the pool reads as not running after 180 s, as before.
- An unknown stored code reads as no code (unchanged).
- A worker built before this change sends no new codes; Status shows what it did before.

## Observability
The pool's state change is logged once (`apply-browser pool`, state only), as today. No new event
or span: the heartbeat row is state, not history (NS-225).

## Out of scope
What gets sent: the Gate, `auto_apply` and the submit path don't change. No restart logic for a
pool that won't start.

## Open questions
None.
