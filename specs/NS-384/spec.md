# NS-384: An approved application waiting while sending is off is visible, never silent

Status: slice 1 merged (#843), slice 2 in review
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

### Slice 2: the count
- "Approved, waiting to send: N" on Status (in its first card, marked "Waiting") and on Activity
  (a card before the job list) while any approved application can't go out. No migration.
- What counts (`countApprovedWaiting`, `packages/db`, read-only): an application still at
  `awaiting_approval` whose newest stored package (either table) has a live approval past its undo
  window by the Gate's clock, no live other decision and no withdrawal.
- When it shows (`readWaitingToSend`): only while something stops sending, first match wins:
  `paused` (the `auto_apply` switch is off), `sending_off` (sending applications is off, the value
  in effect as the checklist reads it) or `browser` (sending is on, but the browser pool doesn't
  beat ready). While sending can run, the count is 0 and nothing shows: rounds go out on their own,
  or, when their run already ended, wait under Needs your attention with Try again (NS-385).
- The API's `GET /system/waiting-to-send` (session only) answers `{ count, why }`, a count and a
  fixed code only, never an id.
- The words (`apps/web/src/waiting-to-send.ts`, `waitingView`): `sending_off` links to "What
  Northstar does for you"; `browser` (the worker not running, no Chromium, a failed start: no
  setting fixes those) links to Status, and on Status itself, beside the part that says why, has no
  link; `paused` names the switch ("Sending applications", as Pause or
  resume calls it) and links to Status's Pause or resume, where it is turned back on. A reason the
  page doesn't know shows the count with no link; a failed read shows nothing.

## Acceptance criteria
- [x] `isStartTimeout` reads only Temporal's `SCHEDULE_TO_START` as a start timeout
  (`decide.test.ts`).
- [x] `endingReason` names a `not_started` ending `not_started_sending_off` (`ending.test.ts`).
- [x] On Temporal's test server, an approved round with only the pipeline pool running ends as
  `not_started` with exactly one letter (`temporal.test.ts`; CI runs it, since the sandbox can't
  download the test server).
- [x] Status words the reason without its code (`dead-letters.test.ts`, and the plain-words and
  readability checks).
- [x] Slice 2: the count on Status and Today. `countApprovedWaiting` counts only approved rounds
  past their undo window, and `readWaitingToSend` names the reason, or shows nothing while sending
  can run (`waiting-to-send-read.test.ts`); the API route is session only and answers only the
  count and code (`waiting-to-send.test.ts`); the words and links (`apps/web/src/waiting-to-send.test.ts`).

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
- The nav's health dot: it still follows Status's parts; the count is its own line.

## Open questions
None.
