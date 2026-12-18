# NS-536: Keep raw error messages out of Temporal's history

Status: built
Issue: #1354 (Parent: #1350, found by NS-534's security review)
Requirements: NFR-SEC-004; OBS-001
Rules that apply: `.claude/rules/worker.md` (nothing personal in Temporal's history), ADR-0007

## Why
Temporal keeps an activity's failure message in the workflow's history. A database error's
message can quote its parameters, so a raw error reaching Temporal can put personal text there.
The job pipeline's steps already fail by the error's class only (`scrubbed`,
`activities/pipeline.ts`); four other activities still let the raw error through.

## Behavior
- `relayPackageDecisions`, `sweepStaleClaims`, `notifyHandoffs` and `submitApplication` are wrapped
  in `scrubbed`.
  - Any error that isn't an `ApplicationFailure` becomes a retryable `ApplicationFailure` of type
    `StepError` whose message is the error's class name only.
  - An `ApplicationFailure` (`InvalidInput`, `NotApproved`) passes through unchanged, so the
    workflows read them as before.
- **Retries:** unchanged. `StepError` isn't in any of these workflows' `nonRetryableErrorTypes`.
- **Apply:** the whole `submitOnce` call is wrapped. That covers the last rethrow the issue names,
  and also the package load before it, which could throw the same database error.
- **Relay:** a pass with failed rounds (`RelayRoundsFailed`, counts only) becomes a retryable
  failure of type `RelayRoundsFailed`, keeping its counts message and the counts as details.

## Acceptance criteria
- [x] Each of the four activities fails a raw error by its class only, still retryable. Each test
  fails without the change.
- [x] `InvalidInput` and `NotApproved` failures and the relay's counts still reach the workflow.
- [x] `apps/worker` checks pass.

## Failure modes
Unchanged: a failing pass is retried by the same policy, then lettered as before.

## Observability
The failure's type (`StepError`, `RelayRoundsFailed`) and the error's class stay visible in
Temporal; the activities' own spans and logs are unchanged.

## Out of scope
The `record*Failure` activities (about a dozen across the worker's loops) and
`recordSubmissionEnding`, which write dead letters. They write ids, codes and keys only, but can
also throw a raw database error; #1366 (NS-541) wraps them the same way.
