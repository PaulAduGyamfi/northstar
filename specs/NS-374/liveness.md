# NS-374 slice: closed and stale postings stay out of the queue (#794 item 31)

Requirements: SRC-010 (posting liveness), SRC-012 (freshness first), APPLY-001, RES-001.

## The problem

Posting liveness (`checkPass`, NS-173) runs only when Paul types `jobs check`. Between runs, a
job whose posting closed still looks open, so the job pipeline's starter queues it, tailors a
resume for it and may draft answers, all for a job that can't be applied to. Nothing stops a very
old posting from being queued either: one first seen months ago is very likely filled.

## Slice 1: a maximum age for the queue (no migration)

- `readQueuePass` (`packages/db`, `queue-read.ts`) takes an optional `maxAgeDays`. A queue-band job
  whose posting date, else first-seen date (the age rule the queue and alerts already use), is
  older than that by the Gate's clock is left out and counted as `tooOld`. It is checked before
  the company and preparable rules, so a stale posting never holds back a fresh one at its
  company. A limit that isn't a whole number of at least 1 is refused (`RangeError`).
- `queueReadyJobs` (`packages/pipeline`) passes `MAX_QUEUE_AGE_DAYS` (30) and reports `tooOld` in
  `QueueResult`, so the skip is never silent.
- Paul's own "Prepare an application" (`queueJobForUser`) is unchanged: he can still prepare an
  older job himself.

## Slice 2: liveness on its own loop (needs a migration)

- A worker loop, `posting_check`, on `pipeline`, runs `checkPass` (the same function and stored
  `source:<ats>` switches and breakers as `jobs check`) on its own schedule. A pass failing its
  attempts is a dead letter; it never fails another loop.
- Its pass is recorded for Status ("What runs in the background"). That widens
  `worker_loop_pass`'s CHECK, so it waits for a slot in the migration lane.
- It is a loop of its own, not a step of the board poll: a failing ATS check must not hold back or
  hide behind the poll (Paul's robustness rule, 2026-12-10).

## Decisions made without Paul

- 30 days as the limit: freshness first (SRC-012), and a month-old posting is likely filled. It is
  a constant, not a setting, so it adds no migration; a setting can come later if Paul wants one.
- A too-old job is counted, not lettered: it is a choice the rule makes, not a failure, like
  `cantPrepare` (NS-380).

## Tasks

- [x] `readQueuePass` takes `maxAgeDays` and counts `tooOld` (tests: by first-seen date, no limit,
  refused limits).
- [x] `queueReadyJobs` passes `MAX_QUEUE_AGE_DAYS` (tests: left out and counted, the posting date
  before first seen, never holding back a fresh job at the same company).
- [x] Slice 2: the `posting_check` loop: `postingCheckWorkflow` hourly on `pipeline`, `checkPostings`
  over `postingCheckPorts` (the `jobs check` binding, `checkWindow`), recorded on Status, a
  `jobs.check` letter a failing pass, migration 0150 adding `posting_check` to the loop CHECK
  (tests: the activity, the workflow's loops and bundle, `ensureLoops`, the loop CHECK, and
  `posting-check-e2e.test.ts`: a twice-closed posting withdraws its waiting application and
  closes its request).
