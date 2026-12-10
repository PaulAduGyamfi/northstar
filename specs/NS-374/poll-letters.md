# NS-374 (#794 R8): letters for postings and scores that keep failing

Parent: #794 (robustness pass). Requirements: RES-007 (dead letters), OBS-001.

## Problem

The worker's board poll handles two kinds of failure one item at a time, and both leave no visible item:

- A posting it read but couldn't save is counted on the board's span (`source.failed`). The board stays `ok` unless every save failed.
- A job a scoring pass couldn't save is counted on `fit.score`'s span (`fit.failed`).

Each is retried on a later pass. If one keeps failing (a CHECK the row breaks, a bad value), it fails every minute and shows only in traces. Item 25 gave the alert and embedding steps a daily letter; these two have none.

## Change

- `pollDue` adds `saveFailed` to its `PassSummary`: postings read but not saved, summed over boards. The field is set only when non-zero, so older summaries are unchanged.
- The board poll activity counts, per candidate and UTC day, the passes in which `saveFailed > 0` and, separately, those in which scoring's `counts.failed > 0`. This count lives in the worker process.
- From the `FAILING_PASSES`th (3) such pass of the day, it records item 25's step letter. The letter's step is `save` or `score`, and its reason code is `save_pass_failed` or `score_pass_failed`. It counts as 1 try, and its key `jobs.poll:<candidate>:<step>_pass_failed:<day>` stores one letter a day.
- A letter is best effort, as item 25's are. It never fails the poll, and a write that throws is logged by class.
- The pass's result and span carry `saveFailed` and `scoreFailed` when they are non-zero. They are counts only.
- Status words both letters ("some new job postings couldn't be saved on several checks in one day", "some saved jobs couldn't be scored on several checks in one day").

## Decisions

- Three passes a day rather than the first failure. One failed save or score is often a blip the next pass clears, and the request was for "keeps failing".
- The count is kept in the process, not stored. No migration is needed. A restart only restarts the day's count, which can delay a letter but never repeat one, because the key holds the day.

## Not in scope

`jobs run` / `jobs score` in a terminal already print their failures.
