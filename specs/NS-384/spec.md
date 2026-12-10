# NS-384: An approved application waiting while sending is off is visible, never silent

Status: slice 1 in review
Requirements: RES-007 (dead letters), APPLY-006, OBS-001
Rules that apply: ADR-0001, ADR-0007, `.claude/rules/worker.md`, `.claude/rules/web.md`
Parent: #794 item 19 (issue #805)

## Why
`submitApplication` runs on the `apply-browser` queue, which only has a worker while sending is
on. The activity had no `scheduleToStartTimeout`, so an approved round with sending off waited in
the queue for good. Status read the turned-off pool as fine, so nothing told Paul that approved
applications were waiting.

## Behavior
### Slice 1: the start limit and its letter
- The submission run's call to the gateway now has a one-hour start limit (`START_LIMIT`). It
  applies only to runs that reach this code, behind `patched("ns-384-start-limit")`; older runs
  keep the call their history recorded.
- When no browser pool picks the task up within the hour (sending is off), the run ends as
  `not_started` and records one `apply.submission` dead letter, `not_started_sending_off`.
- It never asks again by itself. The first draft did, so it would go on once sending was back on.
  The security review found that unsafe: Status offers "I'll do it myself" and "Stop trying" on
  the letter, and a send after Paul applied by hand would be a second application. The approval
  stays live, so the round can be started again on purpose (NS-385, #806, "Try again").
- Only a task no earlier attempt ran reads as "couldn't start" (`isStartTimeout`: a retry's
  timeout carries the earlier attempt's failure as its cause). A retry that timed out after an
  attempt reached the gateway fails as `activity_failed`, as before, since that attempt may have
  sent it; the stale-claim sweep closes its claim (`outcome_unknown`).
- An hour, not less: with one browser at a time, a few rounds queued behind each other must not
  read as "sending off".
- Status words the reason in plain words (`apps/web/src/dead-letters.ts`).

### Slice 2: the count (next)
"Approved, waiting to send: N" on Status and Today while any approved round can't start. It
links to "What Northstar does for you" and names the paused switch when that switch is
`auto_apply`.

## Acceptance criteria
- [x] `isStartTimeout` reads only Temporal's `SCHEDULE_TO_START` as a start timeout
  (`decide.test.ts`).
- [x] `endingReason` names a `not_started` ending `not_started_sending_off` (`ending.test.ts`).
- [x] On Temporal's test server, an approved round with only the pipeline pool running ends as
  `not_started` with exactly one letter (`temporal.test.ts`; CI runs it, since the sandbox can't
  download the test server).
- [x] Status words the reason without its code (`dead-letters.test.ts`, and the plain-words and
  readability checks).
- [ ] Slice 2: the count on Status and Today.

## Failure modes
- The ending activity fails while recording the letter: it retries until the database is back,
  as any ending does, and the run waits on it.
- A pool that is on but busy for over an hour (many rounds queued) ends that run too, with the
  same letter. Nothing is lost: the approval stays live for a restart.
- Until NS-385 (#806) lands, such a round is a dead end in the app. The starter won't restart it
  (its window is an hour and Temporal refuses the same id), and the letter's "Try again" says it
  can't restart. Before this ticket it went out by itself once sending was back on, but silently
  and unsafely (above). NS-385 is the next ticket, by the same agent.

## Observability
One `dead_letter.recorded` feed line per run (the letter's own event). No new span: the workflow
does no I/O.

## Out of scope
- Restarting a run that ended. That is NS-385 (#806), the redrive.
- The count on Status and Today (slice 2).

## Open questions
None.
