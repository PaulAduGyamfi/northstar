# NS-541: Keep raw error messages out of Temporal's history in dead-letter activities

Status: built
Issue: #1366 (Parent: #1354, found by NS-536's security review)
Requirements: NFR-SEC-004
Rules that apply: `.claude/rules/worker.md` (nothing personal in Temporal's history)

## Why
NS-536 made the worker's pass activities fail by the error's class only. The dead-letter activities
still let a raw database error reach Temporal, which keeps its message in the workflow's history.
They write ids, codes and keys only, but a database error's message can quote its parameters.

## Behavior
- These activities are wrapped in `scrubbed` (`activities/pipeline.ts`): the twelve `record*Failure`
  activities and `recordSubmissionEnding` (board poll, discovery seed, submission ending, Google
  reads and writes, notify, posting check, prep plan, provider poll, relay, starter and sweep).
  - Any error that isn't an `ApplicationFailure` becomes a retryable `StepError` named by its class
    only.
  - `InvalidInput` (a malformed letter or argument) passes through unchanged.
  - Retries are unchanged.
- **Cancellation:** `scrubbed` now also lets Temporal's `CancelledFailure` through, so a cancelled
  activity is reported as cancelled, never as a failed step. Nothing throws one today; this was the
  NS-536 reviewer's note.
- **Google writes pass:** its own letter (`letterOnce`, for a refused client or a broken grant)
  now fails a database error by its class only (`GoogleWriteFailed`, retryable), as its `run` call
  already did. The security review found it.
- The worker rule's NS-536 line drops its "don't do this yet" sentence, and says never to build a
  `CancelledFailure` from dynamic text or with a cause.

## Acceptance criteria
- [x] Each of the thirteen activities fails a database error by its class only, still retryable.
  Each test fails without the change.
- [x] `scrubbed` lets a `CancelledFailure` through as it is.
- [x] The Google writes pass's letter fails by class only, still retryable.
- [x] Existing tests pass unchanged: no assertion changed.
- [x] `apps/worker` checks pass.

## Failure modes
Unchanged: a letter that can't be recorded is retried by the same policy.

## Out of scope
Nothing else in the worker throws raw errors to Temporal. The NS-536 and NS-541 reviews checked
every activity: the rest already keep only the class.
