# NS-374 (#794 item 30): read descriptions again for jobs saved without one

Parent: #794. Requirements: MAT-001 (score from the posting's requirements), RES-002/RES-008 (breakers and switches), RES-007.

## Problem

Workday's and SmartRecruiters' board listings carry no description. Since #907, the poll reads a posting's details through the ATS's public API before it saves a new posting. Jobs saved before that have no description, so their text was never scored. The poll never reads a posting it already knows.

## Change

- **The list.** `readDescriptionGaps` (`packages/db`, `description-backfill-write.ts`, read-only) gives ready jobs with no description that have a Workday or SmartRecruiters source and no recorded attempt. Freshest first, by posting date, else first seen. Each comes with its newest such source's link.
- **The read.** `backfillDescriptions` (`packages/sources`, `boards/backfill.ts`) reads at most `BACKFILL_PER_PASS` (2) such jobs a pass.
  - It rebuilds each detail reference from the stored link with `detectAts`, the parser `jobs add` uses. That gives a Workday job path or a SmartRecruiters posting id, never a link from a page.
  - It reads through the poll's own `readPostingDetail`.
  - It asks the `source:<ats>` switch first, then the backfill's own breaker, `source:<ats>:details` (`detailsBreaker`; Status says "Reading job descriptions from …"), so a run of failed posting reads never pauses Paul's own boards (security review). A switched-off ATS or a held breaker leaves the job for a later pass.
  - A link whose API isn't its source's ATS is final, unread.
- **The record.** `recordDescriptionRead` (`packages/db`) records each job once, by `system`, keyed `job:<id>:description_read`, under the job's row lock.
  - It fills the description only while the job still has none, and writes `job.description_read`.
  - When it fills nothing it writes `job.description_read_tried` (outcome `unavailable`).
  - Payloads carry the ATS and a code, never the text.
  - The score's fingerprint includes the description, so the job is scored again in the same pass.
- **What is final.** A posting that answered is final: a 4xx, no text, a shape we don't know, a link no API reads, or a permanent fetch refusal. It counts as the ATS working.
  - No answer, a 429 or a 5xx counts against the backfill's breaker and stops the step for that pass. It becomes final only after failing on `MAX_READ_FAILURES` (3) UTC days, counted in the worker process. A job that failed today is skipped until tomorrow, so one stuck posting never blocks the rest and an outage of a few hours never uses up the backlog (review). `DetailUnavailable` now carries the posting's status for both ATSs. Workday's comes through `workday()`'s optional `onStatus`; `jobs add` doesn't pass it.
  - A pass looks at up to `BACKFILL_LOOK_AT` (10) jobs and reads at most 2, so a paused ATS never starves the other (review).
- **The worker.** The board poll runs the step after reading drafts again and before scoring.
  - A throw is logged by class.
  - It is also one `jobs.poll` step letter a UTC day (`backfill_pass_failed`), never a failed poll.
  - The result and span carry `backfill`.

## Decisions

- No migration: an event per job, as for drafts read again.
- Two reads a pass (about 120 an hour across both ATSs), so the backlog drains slowly.
- A job's failures are counted in the process, not stored. No feed noise and no migration; a restart only delays a final record.
