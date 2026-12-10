# NS-389: Only submissions that pressed submit count toward the daily cap and the 90-second gap

Status: approved (autonomous lane, ADR-0016; agent-filed, Parent: #794; Paul's decision relayed on #813)
Requirements: APPLY-007 (pacing), APPLY-009 (requisition dedupe, unchanged), RES-006
Rules that apply: `.claude/rules/gateways.md` (pacing limits from `loadApplyLimits` only), ADR-0002, ADR-0007, ADR-0012 (append-only)

## Why
`claimSubmission` counts every `apply_submission` row started in the last 24 hours toward the
daily cap (25) and takes the newest row on the ATS for the 90-second gap. Runs that stopped before
anything was pressed (a challenge at open, `form_changed`, a form the package can't fill) used up
real slots and pushed the next real try back, though nothing went to the employer. Paul chose
"Only real tries count (Recommended)": a stop before anything was pressed uses neither.

## Behavior
- New append-only table `apply_submission_press` (migration 0143): one row per submission that
  pressed, or may have pressed, submit. Its composite foreign key keeps it the candidate's own
  claim. Update, delete and truncate are refused.
- `recordSubmitPressed(db, candidateId, submissionId)` (`packages/db`) writes it once, only while
  the claim is `in_progress`. A repeat stores nothing.
- The Apply Gateway writes it through a new required `recordPressed` port right before
  `fillAndSubmit`, in `submitApplication` and in `submitGeneric`. It is never cleared, so a crash
  mid-press still counts. If the write fails, nothing is pressed: the run ends `driver_error`
  before the click.
- A general filler run with an account step records it before the account pages too, since
  signing up or in presses on the employer's site (Paul: "a stop before anything was pressed").
  If that write fails, no account step runs and the run hands off at the `account` stage.
- The press is recorded right before `fillAndSubmit`, so a challenge that appears on the driver's
  re-read just before the click (NS-256) counts even though nothing was clicked: doubt counts.
- The daily cap and the gap count a submission only when it:
  - is still `in_progress` (it may yet press);
  - has a press row;
  - was `submitted`; or
  - ended `outcome_unknown` (a stale claim: doubt counts).

  A `driver_error` after the press began has a press row, so it counts.
- The migration backfills a press row for every existing submission. Earlier runs' presses
  weren't recorded, so doubt counts and no slot is freed by the deploy.
- Unchanged: one in progress per ATS (`AtsBusy`), requisition dedupe and the idempotency key
  still see every row.

## Acceptance criteria
- [x] A stop at open (no press) uses neither the cap nor the gap.
- [x] A pressed submission counts toward both.
- [x] A submission that pressed and then crashed (`driver_error`, or a stale claim) counts.
- [x] The cap still holds at 25 counted tries.
- [x] `AtsBusy`, `DuplicateRequisition` and the idempotency replay are unchanged.
- [x] The gateway writes the press before `fillAndSubmit` (both paths), and a failed write presses nothing.
- [x] The press table is append-only (update and delete are refused); a press on another candidate's or a finished claim is refused.
- [x] `turbo run lint typecheck test` passes for db, gateways and their dependents.

## Failure modes
- The press write fails: nothing is pressed; the run hands off as `driver_error`. Paul retries from "Needs your hands".
- The database is down at claim: unchanged (the claim fails).

## Observability
- The press write runs in a `db.apply.press` span (submission id only).
- No feed event: the claim and its ending already are.

## Out of scope
Changing the cap or gap values; the requisition or idempotency rules.

## Open questions
None.
