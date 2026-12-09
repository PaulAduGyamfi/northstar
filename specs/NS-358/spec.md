# NS-358: Keep a screenshot and step trace when a browser submission stops

Status: built
Requirements: APPLY-006 (handoffs), APPLY-008 (proof), RES-007 (visible failures), OBS-001
Rules that apply: ADR-0002, ADR-0007, ADR-0028, ADR-0034; `.claude/rules/gateways.md`,
`.claude/rules/db.md`, `.claude/rules/worker.md`, `.claude/rules/web.md`
Parent: #720 (agent-filed, `Parent: #493`)

## Why
Today the Apply Gateway keeps a screenshot and the page's HTML only when a submission goes
through (`submission_proof`). When it stops (a challenge handoff, an outcome it can't tell, a
driver error), Paul sees a reason code and nothing of what the browser saw. He should be able to
look at the last page and the steps taken before he decides what to do by hand.

## Behavior
- When a browser submission ends in `needs_human` after the browser opened (a challenge, a form
  that changed, a driver error, no confirmation), the gateway keeps:
  - the last page's screenshot (PNG, viewport only, at most 5 MiB; larger is dropped, never cut);
  - a step trace: the browser steps reached (`open`, `fill`, `submit`, `close`) with their outcome
    and the ending's reason code. Never a typed value, label, URL or page text.
- They are stored once per submission in a new append-only `submission_diagnostic` table, keyed
  by the submission, written only through `apply-write.ts`, right after the ending is recorded
  (the gateway's optional `recordDiagnostic` port). It is best effort: a screenshot that can't be
  taken leaves the trace alone, and a store that fails never fails the ending.
- The application's page ("What happened") and the "Needs your hands" card link to "See what
  the browser saw": the screenshot and the steps in words, served by the API (session only) for
  the candidate's own submission.
- Everything stays in the local database; nothing leaves the machine.

## Acceptance criteria
- [ ] A handoff, a driver error and an unknown outcome each store one diagnostic with the steps
      reached and the reason code; a submitted one stores none (proof covers it).
- [ ] A screenshot over 5 MiB, or one that throws, stores the trace without it.
- [ ] The trace's schema refuses anything but fixed step and outcome codes (a CHECK and Zod).
- [ ] The API serves the candidate's own diagnostic only (another's reads as not found), never
      the apply URL or a typed value.
- [ ] The page and the card link to it; with reduced data (no screenshot) it says so.

## Failure modes
- Screenshot fails or the browser is gone: trace only, the ending is recorded as before.
- Storing the diagnostic fails: the ending still stands; the span says `failed` with the error's
  class only.

## Observability
`apply.submit` span gains `northstar.apply.diagnostic` (`stored`, `trace_only`, `skipped`,
`failed`) and, on a failure, `northstar.apply.diagnostic_error` (the error's class only).
No new event: the handoff's and ending's existing feed lines stand.

## Out of scope
HTML of failed pages (it can hold typed values); videos; diagnostics for the general filler's
pre-approval read (slice 8b's `readGenericPage`).

## Open questions
- None open. A screenshot of a filled form shows Paul's own values: kept only in the local
  database like `submission_proof`'s, never in a log, span, event or the feed (the orchestrator,
  2026-12-09).

## As built
- Slice 1 (no schema): `SubmissionTrace`, `traceRecorder` and `keptScreenshot` in
  `packages/domain`; the drivers' optional `screenshot()`; `drive` and `driveGeneric` record the
  trace and take the screenshot before the browser closes; `keepDiagnostic` behind the optional
  `recordDiagnostic` port. Nothing is stored until slice 2 binds the port (the migration).
- Slice 2 (migration 0136): append-only `submission_diagnostic` with CHECKs on the step codes,
  the screenshot's size and its own hash; `recordDiagnostic` (only a `needs_human` row whose reason
  is the trace's, under its row lock; a repeat answers the first row) and `readDiagnostic` in
  `apply-write.ts`; `dbPorts` binds the gateway's port, and a refusal shows on the span as
  `failed` with its code. The API's `GET /applications/diagnostic` (session only, the screenshot
  as base64); the application page's "What the browser saw" while it waits for Paul's hands, and a
  link to it from the "Needs your hands" card.
- After review:
  - A driver's `screenshot()` stops it first, so no new action starts once the picture is asked
    for. An action already under way can't be stopped that way, so no picture is taken after a
    step timed out: the browser closes at once (the trace alone is kept).
  - The trace's CHECK refuses a step with any other key or a value that isn't a string.
  - The page's first line follows the ending. For `no_confirmation`, `driver_error` and
    `outcome_unknown` (the card's own "may have gone out" list, `MAY_HAVE_GONE`) it says it may
    have gone out and to check first.
  - `fill` only matches answers to the form, and the typing and the press are `submit`, so a stop
    there reads "Was typing or sending". An `unmapped_required` stop names the unanswered questions.
- Not done:
  - A stale claim's `outcome_unknown` had no browser in that run, so it keeps nothing; the
    "unknown outcome" of acceptance 1 is `no_confirmation`.
  - The `close` step code is allowed but not recorded yet.
  - The card links to the section on every handoff, even one from before this change, which
    then reads "Northstar kept nothing from this try."
