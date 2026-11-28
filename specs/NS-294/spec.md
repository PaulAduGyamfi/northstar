# NS-294: Poll watched job boards from the worker, not a terminal

Status: done
Requirements: SRC-012, SRC-013, SRC-015, RES-002, RES-003, RES-007, RES-008
Rules that apply: ADR-0001, ADR-0007, ADR-0015, `.claude/rules/gateways.md` (board polling),
`.claude/rules/db.md` (dead letters), issue #496 (parent #493)

## Why
A finished product doesn't depend on Paul keeping `jobs run` open in a terminal. Today the worker
never polls boards, so no new jobs arrive unless that terminal is running.

## Behavior
- `boardPollWorkflow` runs on the worker's `pipeline` queue (not a `sourcing` queue of its own:
  that needs a `worker_heartbeat` CHECK migration and a pool limit, so it waits for its own
  ticket; a pass is short and heartbeats, so it holds one pipeline slot for minutes at most). Every minute (the same tick as
  `jobs run`) it calls the `pollBoards` activity once per candidate.
- `pollBoards` runs `pollDue` (packages/sources), the same function `jobs run` uses, so a board is
  read only when its tier says it is due (tier 1 every 10 minutes, 2 every 20, 3 hourly). It uses
  the same `source:<ats>` switches and breakers (`dbPollGuard`), backoff and quarantine.
- After each poll the activity runs a scoring pass (`scorePending`) and then the fresh-job alert
  pass (`alertPass`), the way `jobs run` does. An alert pass that throws doesn't fail the pass
  (`scoreThenAlert`): it is logged by error class and the next pass retries. Embeddings are not
  part of this (they stay with the `jobs` CLI while `JOB_EMBEDDINGS` is off by default).
- It does nothing while `WORKER_BOARD_POLL` is off (the default), so a workflow left running from
  an earlier start polls nothing.
- `main.ts` ensures one run (`board-poll`, conflict `USE_EXISTING`) only while the flag is on.
- The activity heartbeats every 20 s (2-minute heartbeat timeout, 30-minute limit), so only a
  worker that died times out, and a second pass for the same candidate in the same worker reads
  nothing (`busy`) instead of reading the same boards twice.
- After 100 passes the workflow continues as new.
- A pass that fails all 3 attempts becomes a `jobs.poll` dead letter, one per workflow run
  (`board_poll:<runId>`), and the next pass tries again. `dead_letter.kind` only checks its shape,
  so this is a new entry in `DEAD_LETTER_KINDS` with its words on Stuck work, and no migration.
- `jobs run` keeps working. README and AGENTS.md say to use the worker, with `jobs run` for
  anyone not running it.

## Acceptance criteria
- [x] `loadWorkerConfig` reads `WORKER_BOARD_POLL` (`on`/`off`, default off) and, when on, the
      `ALERT_*` defaults, refusing a bad one by name (config tests).
- [x] `pollBoards` does nothing while off; on, it polls, then scores, then alerts, and returns
      counts only (activity tests on fakes).
- [x] An alert failure doesn't fail the pass; a poll or score failure does, by class name only.
- [x] The workflow calls the activity each pass, records one dead letter for a pass that failed
      all its attempts and keeps going. It is the starter's loop with its own activities, built by
      Temporal's bundler in `bundle.test.ts`, as the starter's is; the activity and the letter are
      tested on fakes, and `board-poll-e2e.test.ts` runs the real bindings on PGlite.
- [x] `main.ts` ensures the run only while the flag is on (client test for the ensure helper).
- [x] `.env.example`, README and AGENTS.md updated.

## Failure modes
- A board that fails: that board's result, backoff, quarantine after 5 (unchanged `pollDue`).
- A board held back by its switch or breaker: not recorded, stays due (unchanged).
- The database down: the pass fails, is retried 3 times, then a `jobs.poll` dead letter; the next
  pass a minute later tries again.
- The alert pass failing: logged by class, retried next pass, never fails the poll.

## Observability
- Existing spans and events from `pollDue`, `scorePending` and `alertPass`.
- The dead letter's `dead_letter.recorded` event is its feed line, and Stuck work words it.

## Out of scope
- Embeddings after the poll (the CLI keeps them).
- Polling liveness (`jobs check`) from the worker.
- Any change to `pollDue` or the board readers.

## Open questions
- None: the issue states the schedule, flag and dead-letter kind.
