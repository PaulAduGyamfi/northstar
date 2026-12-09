# NS-356: One board poller at a time, and flag boards that keep returning nothing

Status: in progress
Requirements: SRC-003 (board polling), RES-002/003 (backoff, quarantine), RES-013 (health)
Rules that apply: ADR-0007, ADR-0015, `.claude/rules/gateways.md` (board polling), `db.md`.
Issue: #718 (agent-filed, Parent: #493).

## Why
`jobs run` in a terminal and the worker's board poll (`WORKER_BOARD_POLL=on`) can both read the
same due boards at once: the worker's guard is in-process only. That doubles each ATS's requests
and races the per-board state. And a board that answers fine with zero postings, poll after poll,
looks healthy on Status even when its URL or the ATS's shape has quietly broken.

## Behavior
1. **One pass at a time.** `pollDue` first takes the candidate's board-poll lease
   (`board_poll_lease`, one row per candidate: a random holder token and an expiry). It takes it
   only when no row exists, the row has expired, or the row is its own. It renews the lease before
   each board and releases it when the pass ends, also after a failure. A pass that can't take the
   lease reads nothing and reports `busy`. A crashed pass's lease expires after
   `POLL_LEASE_SECONDS` (5 minutes, longer than one board's read and save), so the next pass after
   that reads. Both `jobs run`/`jobs poll` and the worker go through `pollDue`, so both are
   covered.
2. **Empty boards are flagged.** `company_watch.consecutive_empty` counts polls in a row that
   answered OK with zero postings. A poll with postings, or a failed poll, sets it back to 0, and
   Paul's retry clears it. At `EMPTY_AFTER` (5) or more, Status shows the board as degraded: "This
   company's job board has shown no jobs 5 times in a row. It may have moved. Open Companies to
   watch to check it". The board keeps being polled on its tier; nothing is quarantined.

## Acceptance criteria
- [ ] Two passes for one candidate: the second gets `busy` and reads no board while the first
  holds the lease; after release, or past expiry, it reads.
- [ ] The lease is released when a pass throws.
- [ ] `consecutive_empty` counts OK-and-empty polls, resets on postings, on a failure and on retry.
- [ ] `systemHealth` shows a board with 5+ empty polls as degraded, in plain words.
- [ ] The worker's and the CLI's passes say "busy" in their own words; nothing else changes.
- [ ] Lint, typecheck and tests pass in every touched package.

## Failure modes
The lease is a database row: Postgres down means the pass fails as it does today. A holder that
dies leaves a lease that expires on its own. A lease read that throws fails the pass (never reads
without it).

## Observability
A new `source.poll_pass` span per pass holds `source.lease` (`taken`, `busy` when refused at
the start, `lost` when another pass took it partway), `source.boards` (the boards it got to) and,
when giving the lease back failed, `source.lease_release_failed` (the error's name). The `source.polled` event gains
`empty` (the streak count). Health shows the empty board.

## Out of scope
Detecting a moved board automatically; quarantining empty boards.

## Decisions made without Paul
- A schema change (migration): a new `board_poll_lease` table and one column on `company_watch`.
  Taken in the migration lane after the orchestrator's go-ahead.
- A diff over ~300 lines (about 500 with tests and docs): the lease, the streak, their wiring in
  both pollers and the tests for each don't split into smaller useful pieces.
- The lease is renewed between boards, not during one: a single board's read and save running
  past 5 minutes could let another pass start beside it on the other boards. Dedupe and
  `savePollResult` already make such an overlap harmless, as before this ticket.
- A lease row with expiry rather than a Postgres advisory lock: the apps use a connection pool,
  so a session lock would need a pinned connection held for the whole pass, and a transaction lock
  would hold a transaction open across network reads.
