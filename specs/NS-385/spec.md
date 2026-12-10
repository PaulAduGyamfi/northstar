# NS-385: A submission that gave up after 20 waits can be started again

Status: in review
Requirements: RES-006 (safe to repeat), RES-007 (dead letters), APPLY-006
Rules that apply: ADR-0001, ADR-0002, ADR-0007, `.claude/rules/worker.md`, `.claude/rules/db.md`,
`.claude/rules/web.md`
Parent: #794 item 20 (issue #806)

## Why
`submissionWorkflow` gave up after 20 waits of any kind, about 4.5 hours of `HeldBack` or
`AtsBusy`. The workflow id `submission:<applicationId>:<packageSha256>` (`REJECT_DUPLICATE`) then
refused a restart for that round, so the approved application stayed at `awaiting_approval` for
good. Its only trace was a `gave_up_*` dead letter whose "Try again" did nothing. Since NS-384, a
round sending couldn't start (`not_started_sending_off`) ends the same way.

## Behavior
### Waits with a known end don't count (worker)
- Only `InProgress` and `AtsBusy` waits count toward `MAX_WAITS` (20) (`COUNTED_REFUSALS`).
  Nobody knows when those end.
- `HeldBack` (Paul's switch decides), `Paced`, `DailyCapReached` and `UndoWindowOpen` (dated)
  never count.
- Any run still stops after `MAX_TOTAL_WAITS` (300) waits of any kind: about three days of
  15-minute waits behind a pause. So an approval is never sent weeks later when a pause ends, and
  the run's history stays well under Temporal's limits (about 10 events a wait).
- Behind `patched("ns-385-counted-waits")`: a run from before it, replaying, counts every wait as
  before.

### Try again starts the round once more (redrive)
- Paul's "Try again" on an `apply.submission` letter whose run ended without sending is redriven:
  `gave_up_*`, `activity_failed` or `not_started_sending_off`. Only his own press counts, pressed
  within the last 24 hours and after this change shipped (`REDRIVE_FROM`: before it, Status said
  Try again restarted nothing), on the application's newest submission letter, written after the
  approval took effect. So an older letter's Try again never sends a later round that Paul may
  have chosen to apply for himself (security review).
- The starter's pass, on or off, reads such letters (`readRedriveRounds`, `packages/db`, read-only).
  A letter qualifies when:
  - the application is still `awaiting_approval`;
  - its newest stored package's request is not withdrawn;
  - the request has no live rejection, and a live approval past its undo window.
- For each such round it:
  1. starts a new run `submission:<applicationId>:<packageSha256>:redrive:<letterId>`, one per
     letter, which Temporal accepts beside the closed first run;
  2. signals it the approval's decision id;
  3. records `apply.submission_redriven`, keyed per letter, with a feed line.
- A recorded letter is never read again, so one Try again starts one run.
- The run carries the same three ids, so it is pinned to the same stored package. The Apply
  Gateway verifies the approval again and claims once (RES-006): a round that had in fact gone out
  replays its claim and never submits twice.
- Refusals (`refused_*`) and Gate endings (`not_approved_*`) are never redriven: trying again
  can't help them, and their words say so.
- Status words what Try again does for each.

## Acceptance criteria
- [x] `decide` keeps waiting behind a pause past 20 waits and gives up on 20 counted ones, or on
  `MAX_TOTAL_WAITS` (`decide.test.ts`).
- [x] `readRedriveRounds` gives a retried, redrivable letter's round with its live approval,
  and nothing for a letter not retried, a refused or Gate ending, a recorded one, an approval in
  its undo window or a withdrawn request (`submission-redrive.test.ts`).
- [x] The starter starts a retried round with its approval and records it, even while off; a run
  that already ended is recorded too, and a failed start records nothing (`starter.test.ts`).
  `startRedrive` starts one run per letter and signals it (`client.test.ts`).
- [x] Status words Try again on a submission letter in plain words (`dead-letters.test.ts`).

## Failure modes
- The start works but the signal or the record fails: the next pass finds the run already
  started, signals it again (the first decision wins) and records it.
- Temporal forgets the closed redrive run after its retention: the record keeps the letter from
  being read again.
- The approval was withdrawn after Try again: the letter is no longer read; Status still says it
  was sent back.
- The approval is withdrawn in the moment between a redrive run's start and its signal: that run
  waits with no decision and sends nothing (no decision id, so the gateway can't act). It is a
  quiet stuck run, not a send risk.

## Observability
`apply.submission_redriven` (ids only) is the feed line. The run's own ending, if any, is its own
letter, keyed by its own run id.

## Out of scope
- Restarting refused or not-approved endings.
- The Status count of approved rounds waiting (NS-384 slice 2).

## Open questions
None.
