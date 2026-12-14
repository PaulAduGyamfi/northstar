# NS-433: Start a fresh preparation attempt now

Status: implemented
Requirements: APPLY-001, UX-014, RES-006
Rules: ADR-0001, ADR-0007; .claude/rules/worker.md

## Why
An explicit retry currently reports success for a completed workflow without doing any work.

## Behavior
An explicit retry uses the existing preparation ID with Temporal's atomic reuse and conflict policies. A completed run can restart; simultaneous clicks share an active run. The scheduled sweep retains its once-per-key behavior. Unavailable Temporal produces a failure response through the existing API fallback, and ineligible applications do not start.

## Acceptance criteria
- Closed and active runs, concurrent clicks, ineligible applications, and connection errors have synthetic regression coverage.
- Normal background starts still reject previously used IDs.
- Package approval and submission idempotency stay enforced by the existing pipeline.

## Failure modes and observability
Connection failure is reported through the existing retry response; the regular sweep remains the fallback. No personal data or new event fields are added.

## Out of scope
Changing application approval policies or UI layout.
