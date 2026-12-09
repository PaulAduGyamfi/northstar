# NS-357: Permanent errors stop retrying and become visible

Status: in progress (slice 1)
Issue: #719 (agent-filed, Parent: #493)
Requirements: RES-007 (dead letters), RES-006 (safe retries), OBS-001
Rules that apply: ADR-0007, `.claude/rules/worker.md`, `.claude/rules/web.md`

## Why
Workflows mark only `InvalidInput`, `NotApproved` and `PipelineStopped` as non-retryable. A
permanent upstream answer is thrown as retryable and tried again with backoff, even though the
same request gets the same answer. Examples: Google refusing a request with 400, 401, a
non-rate-limit 403 or 404, or Claude refusing a request with 400. Only after every attempt does a
generic "none of the tries worked" letter appear. Paul waits longer, and the letter doesn't say
that trying again won't help.

## Behavior
**Slice 1: the permanent kind and the Google reads.**
- `packages/inbox` marks a Google read's error as a refusal when Google answered that the request
  is wrong: any status the shared GET doesn't retry, never a fault. `isGoogleRefusal` tells a
  caller so, beside the existing fault marking.
- The worker has one permanent error type, `PermanentFailure`, in `src/permanent.ts`.
  `permanentReason(error)` gives a fixed code for an error that won't change on a retry, else
  null:
  - `google_refused` for a Google refusal;
  - `model_refused` for an `LlmTransportError` that isn't retryable.
- The Google reads activity throws a permanent error as `ApplicationFailure.nonRetryable` of that
  type, so Temporal tries it once. The workflow lists the type as non-retryable too.
- The workflow turns that failure into one letter per run, `<what>_refused` (one attempt).
  "Needs your attention" words it as Google refusing the read, so trying again won't help, and
  points Paul to Gmail and Calendar in Settings.

**Later slices:** the same type for the other activities' permanent answers (the job pipeline's
form read, the board poll and answer drafts), each with its own words.

## Acceptance criteria
- [ ] A Google refusal is marked, a fault isn't (tests).
- [ ] `permanentReason` names the two kinds and nothing else (tests).
- [ ] The activity throws a non-retryable `PermanentFailure` for a refusal and still a retryable
      one otherwise (tests). The workflow records `<what>_refused` (bundle test).
- [ ] The words exist and pass the plain-words and readability tests.
- [ ] AGENTS.md and the worker rule describe it.

## Failure modes
An error the classifier doesn't know stays retryable, as today: being wrongly retried is safer
than wrongly giving up. A permanent refusal never stops the next pass: the inbox is read again on
its interval.

## Observability
The `google.read_pass` span keeps the error's class. The letter's reason code says it was refused.

## Out of scope
Changing which statuses Google's shared GET retries; other activities (later slices).
