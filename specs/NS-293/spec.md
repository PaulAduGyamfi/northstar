# NS-293: Queue a job yourself from Jobs, and prepare a rejected application again

Status: approved (autonomous lane, ADR-0016; parent #493, issue #495; supersedes #474)
Requirements: APPLY-001, APPLY-004, APPLY-007, SRC-013, OBS-001, RES-006, UX-020
Rules that apply: ADR-0002, ADR-0012, ADR-0023, `.claude/rules/db.md`, `.claude/rules/api.md`,
`.claude/rules/web.md`, `.claude/rules/tests.md`

## Why
Today the only way a job becomes an application is the worker's own rule: its fit lands in the
queue band, under a daily cap. Paul has to be able to say "apply to this one" himself, and to send
an application package he turned down back for another round. He re-queues by hand: a turned-down
application is never re-queued on its own (the conservative choice for #474).

## Behavior
Delivered in two slices (two pull requests).

### Slice 1: "Queue it" on Jobs
- `queueJobForUser` (`packages/db`, `queue-write.ts`) creates a `queued` application for one of
  Paul's jobs through `createApplication`, with `startedBy: "northstar"` (Northstar found the job;
  the origin buckets stay as they are) and the event's actor `user`. It refuses:
  - a job that isn't Paul's (`JobNotFound`);
  - a draft job (`JobNotReady`);
  - a job whose posting is known closed (`PostingClosed`, the liveness rule `isPostingClosed`);
  - a job that already has its one application (`application_one_per_job`): `AlreadyApplied`,
    with its id and whether it is still open (open answers "already added").
- Its idempotency key is `job:<jobId>:queue`, the worker's own key (`queueKey`, moved to
  `packages/db`), so the worker and Paul can never both create one; two racing calls share it,
  and one replays the other.
- `createApplication` takes an optional `actor` (`system` by default, or `user`).
  `countQueuedToday` counts only the worker's own (`actor = system`), so Paul's choices never use
  up the worker's daily cap. Submissions stay paced and capped by the Apply Gateway (APPLY-007).
- Feed: `application.created` by `user` at `queued` reads "You chose a job to apply to: Northstar
  will prepare the application".
- API: `POST /jobs/queue` (session only, `{ jobId }`) answers `{ result: "added" | "already_added",
  applicationId }` or 404 `not_found`, 409 `draft` / `posting_closed` / `already_applied`, 503
  `unavailable`. `GET /jobs` gives each job its `id` (for the button only, never shown) and its
  `application` (`{ id, open }` or null).
- Web `/jobs`: a "Prepare an application" button on each job without an application. After a
  click it says "Added to your list. Northstar prepares it on its next run. Nothing is sent until
  you approve it." (the button stays down; the next visit shows the Pipeline link) or why not, in plain words; a job with one says "You're applying to this job." (or "You
  applied to this job before.") with a link to it on the Pipeline.

### Slice 2: "Prepare again" on a turned-down application
- `requeueTurnedDown` (`packages/db`, `requeue-write.ts`) moves an `awaiting_approval` application back to
  `queued` through `transitionApplication`, by `user`, with `reasonCode: "prepare_again"`, keyed
  `application:<id>:requeue:<request id>` (one per turned-down round: a repeat replays it). Only
  when the newest stored package's Gate request has a live rejection that took effect (past its
  undo window, by the Gate's clock) and no withdrawal; otherwise `NotTurnedDown` (or `NotFound`). `canPrepareAgain` gives the page the
  same answer.
- Feed: "You asked Northstar to prepare an application again".
- Web `/pipeline/<id>`: when it can, a line ("You turned this application down. If you want another
  try, change anything you like first…") and a "Prepare it again" button.
- A turned-down package is never filed again as it was: its Gate request stays rejected (never
  pending again or replayed), and the starter never restarts its round (`readPipelineWork` leaves
  rejections out, and `preparePackage` refuses an application at `awaiting_approval`). Only after
  Paul's "Prepare it again" does a new round run, and it files a new package under a new id
  (`packageIdFor` takes the round), built from the inputs as they are then (the same content if
  Paul changed nothing; decision in the PR, with the stricter option for Paul).
- The Gate never lets a policy approve that new round: `requestPackageApproval` passes the
  package's application to `requestApprovalWithFacts`, and any earlier package of that application
  Paul rejected, undid or withdrew (`applicationDeclinedBefore`) makes it `declined_before`, so it
  waits for him. (Found by the security review: each round has its own subject, which the
  per-subject `declinedBefore` can't see across.)
- API: `POST /applications/requeue` (session only, `{ applicationId }`): `{ result: "queued" }`, or
  404 `not_found`, 409 `not_turned_down`, 503. `GET /applications/timeline` says whether the
  application can be prepared again (`canPrepareAgain`).

## Acceptance criteria
- [ ] db tests: `queueJobForUser` creates a queued application by `user` and refuses each case;
      a racing pair makes one; the rule's key replays Paul's; `countQueuedToday` leaves Paul's out.
- [ ] db/pipeline test: a turned-down round never restarts on its own; after "Prepare it again" a
      new package under a new id and a new Gate request is filed, and the rejected request stays
      rejected; asking twice moves once; each refusal (waiting, undo window, not found).
- [ ] API tests for both routes: each answer and refusal, session required.
- [ ] Web tests: the button's words for each answer.
- [ ] Feed tests for both new lines.
- [ ] `/verify` green in every touched package.

## Failure modes
- Postgres down: both routes answer 503 and the page says it couldn't save; nothing half-written
  (one transaction each).
- Double click or retry: the keys above make a repeat a replay.
- The worker isn't running: the application waits at `queued`; the Pipeline shows it.

## Observability
`application.created` (actor `user`) and `application.queued` (`reasonCode: prepare_again`) with
their feed lines; the existing `db.application.*`, `approval.request` and `api.request` spans.

## Out of scope
Re-queueing on rejection automatically; editing a package before re-queueing (the Queue's edit
already exists); a "skip this job" action.

## Open questions
- The issue says `startedBy: user`. `STARTED_BY` has no `user`, and adding one changes the credit
  report's buckets; Paul's choice is recorded as the event's actor instead (decision in the PR).
