# NS-358: Keep a screenshot and step trace when a browser submission stops

Status: draft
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
  by the submission, written only through `apply-write.ts`, in the same transaction as the
  ending. A screenshot that can't be taken leaves the trace alone.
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
- Storing the diagnostic fails: the ending still records (the diagnostic is written in the same
  transaction; a refused diagnostic is left out, never failing the ending). Recorded on the span.

## Observability
`apply.submit` span gains `northstar.apply.diagnostic` (`stored`, `trace_only`, `skipped`).
No new event: the handoff's and ending's existing feed lines stand.

## Out of scope
HTML of failed pages (it can hold typed values); videos; diagnostics for the general filler's
pre-approval read (slice 8b's `readGenericPage`).

## Open questions
- A screenshot of a filled form shows Paul's own values on his own machine. Kept local like
  `submission_proof`'s screenshot; confirm that is acceptable.
