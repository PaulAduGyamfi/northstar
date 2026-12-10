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
- When no browser pool picks the task up within the hour, nothing was claimed, so asking again is
  safe. The run then:
  - records one `apply.submission` dead letter, `not_started_sending_off`, on its own key
    (`notStartedKey`), so the run's later ending still records its own letter;
  - asks again. The round stays restartable by itself: once sending is back on, the same run
    submits, with no click.
- Start timeouts don't count as gateway calls or as `decide`'s waits.
- After `MAX_NOT_STARTED` (14 × 24) limits pass with no pool, about two weeks, the run ends as
  `not_started`. That ending is its own letter (`not_started_ended`), so a run can't live for good
  while sending stays off.
- An hour, not less: with one browser at a time, a few rounds queued behind each other must not
  read as "sending off".
- Status words both reasons in plain words (`apps/web/src/dead-letters.ts`).

### Slice 2: the count (next)
"Approved, waiting to send: N" on Status and Today while any approved round can't start. It
links to "What Northstar does for you" and names the paused switch when that switch is
`auto_apply`.

## Acceptance criteria
- [x] `isStartTimeout` reads only Temporal's `SCHEDULE_TO_START` as a start timeout
  (`decide.test.ts`).
- [x] The not-started letter and the run's ending are stored apart, so both show
  (`activities/ending.test.ts`).
- [x] On Temporal's test server, an approved round with only the pipeline pool running records
  one letter over three start limits, then submits once when the browser pool starts
  (`temporal.test.ts`; CI runs it, since the sandbox can't download the test server).
- [x] Status words the two reasons without their codes (`dead-letters.test.ts`, and the
  plain-words and readability checks).
- [ ] Slice 2: the count on Status and Today.

## Failure modes
- The ending activity fails while recording the letter: it retries until the database is back,
  as any ending does, and the run waits on it.
- A pool that is on but busy for over an hour (many rounds queued) records the letter once per run
  too. Its words say sending couldn't start yet, not that Paul did anything wrong, and the run
  still goes on by itself.

## Observability
One `dead_letter.recorded` feed line per run (the letter's own event). No new span: the workflow
does no I/O.

## Out of scope
- Restarting a run that already ended. That is NS-385 (#806), the redrive.
- The count on Status and Today (slice 2).

## Open questions
None.
