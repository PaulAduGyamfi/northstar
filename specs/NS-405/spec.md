# NS-405: A job queue Paul can inspect, trim and star

Status: slices 1 to 3 built
Requirements: SRC-013 (the jobs list), UX-014 (every score has a why), UX-020 (one status vocabulary)
Rules that apply: ADR-0002 (the Approval Gate), ADR-0045 (the obsidian look),
`.claude/rules/web.md`, `.claude/rules/db.md`. Parent: #794. Issue: #965.

## Why

Paul asked for a queue like ApplyASAP's (relayed by the orchestrating session, 2026-12-10). It is
a queue of jobs waiting to be applied to, where he can "inspect those jobs, like job description,
see how much they're paying, see more details", and "remove it from the queue, or kind of just say
I like it and keep it in the queue".

## Behavior

### Slice 1: a job's own page, `/jobs/<id>`

- **What the page shows:**
  - the title, company, place and whether the job is remote, and how long ago it was posted;
  - the pay the posting states (`payWords`: "$150,000 to $180,000 a year"), or that it states
    none;
  - the fit score and its why (the same `fitWords` and `whyLines` as Jobs);
  - a closed posting or a draft, said in words;
  - its application's status in `STATUS_WORDS`, linked to that application;
  - "Prepare an application" when the job is ready and has no application;
  - the posting's link (https only, a new tab);
  - the posting's description as plain text, grouped under its own headings with bullets and
    numbered steps. With three or more populated sections, readers can jump to one from an
    outline beside the text on desktop or from a compact menu on phones.
- **The API.** `GET /jobs/detail?id=` (session only) reads `readJobDetail` (`packages/db`,
  read-only: the candidate's own job, its newest fit score, whether its posting is known closed,
  and its one application).
  - Every posting field passes `postingText`. The description is split into lines, each through
    `unhiddenText`: hidden characters go, there are at most 200 lines of 2,000 characters each,
    and they are never HTML.
  - Pay leaves the API only as positive numbers, a three-letter currency code and a period.
  - The application's status leaves only as a plain code, and the page words it.
- **Where it is linked from:**
  - Jobs: each title, and each job Paul added.
  - Activity: each new match.
  - An application's peek drawer: "See the job". Applications' rows open the drawer, so queued
    rows link here through it.
  - For that, `listApplications` and the timeline now give each application's `jobId`.

### Slice 2: queue actions

They apply to an application that hasn't gone out: `queued`, `package_ready` or
`awaiting_approval` (`IN_QUEUE`). They live in `packages/db`'s `queue-actions-write.ts`.

- **Remove from queue** (`removeFromQueue`).
  - It moves the application to `withdrawn` by `user` with reason code `removed_by_you`, through
    `transitionApplication`, keyed once per application.
  - It then closes, through the Gate's `withdrawApproval` by `user`, the application's open
    package requests and its answers to this job's own questions (kind `this_application`).
    Those are found the way the posting-closed sweep finds them (`openPackageRequestIds`, now
    shared).
  - Answers to known questions stay: they are banked for later applications.
  - A second click replays: one event, and anything left open is closed again.
  - A package round or answer filed after the removal is refused (the application is withdrawn),
    checked under the application's row lock in the filing transaction.
  - The queueing rule never takes that job again: a job has one application
    (`application_one_per_job`), and this one stays.
  - A submission already claimed has moved on to `submitting`, so it is refused with
    `NotInQueue`.
- **Keep** (`setKept`). A star by `user`, one `queue.kept` or `queue.unkept` event per change on
  `application:<id>`, the newest current. There is no table and no migration, and the same state
  again stores nothing.
  - `readKept` reads which applications are starred.
  - `readPipelineWork` prepares starred applications first (`isKept`), then freshest first.
- **The API.** `POST /applications/remove` and `POST /applications/keep` (session only;
  `404 not_found`, `409 not_in_queue`, `503` without the database's message). `GET /applications`
  and the timeline give each application's `kept`, false when that read fails.
- **The web app.** "Star it" / "Take the star off" (only while still being prepared, `mayStar`:
  the star changes nothing once a package waits for Paul's OK) and "Remove from queue" (`QueueActions`,
  `app/queue-actions.tsx`, words in `src/queue-actions.ts`) show on the application's page and on
  the job's page while the application is in the queue. Remove asks once more first ("Yes, remove
  it" or "Not now").
- **The feed** says "You removed a job from your queue", "You starred a job in your queue, so
  Northstar works on it first", and "You took the star off a job in your queue".

### Slice 3: a Queue view in Applications

Applications has a third view, Queue (`?view=queue`), beside Live and List. It lists every
application not yet sent, in the order Northstar works on them (`queueRows`,
`src/applications.ts`; a filtered list hides the places, since they aren't the real line):
- those being prepared, starred first and then the freshest, as the starter takes them;
- then those waiting for Paul's OK, oldest first.

Each row is numbered and opens the job's own page, and has "Star it" (while being prepared) and
"Remove from queue" under it.

## Acceptance criteria

- [x] `readJobDetail` reads one job's fields, newest score, closed state and application, and
  nothing for another candidate (`packages/db`, `fit.test.ts`).
- [x] `GET /jobs/detail` answers 401 with no session, 404 for a job that isn't Paul's, 400 for a
  bad id and 503 without the database's message. It gives the description as plain lines and
  drops a link that isn't https (`apps/api`, `jobs.test.ts`).
- [x] The page words pay, state and application, and Jobs, the peek drawer and the page agree on
  the job's address (`apps/web`, `job-page.test.ts`).
- [x] About the job keeps the employer's wording, treats markup as text and supports keyboard
  navigation even if a section title appears twice (`apps/web`, `job-description.test.ts`
  and `phone-browser.test.tsx`).
- [x] The plain-words and readability tests pass on the new page's words.
- [x] Slice 2 (`packages/db`, `queue-actions.test.ts`):
  - `removeFromQueue` withdraws as Paul's removal from queued and from being prepared;
  - it replays a second click, which closes what a first call left open;
  - it closes the waiting package, an approved package, and this job's own answer, while keeping
    a reusable answer waiting;
  - it refuses a sent application and another candidate's;
  - a package round or answer filed after the removal is refused;
  - `setKept` stars once, takes a star off and refuses a sent application;
  - a starred application is first in the starter's order, and goes back to its place once its
    star is taken off.
- [x] Slice 2 API (`pipeline.test.ts`, `jobs.test.ts`): 401, 400, 404, 409 and 503 for both
  routes, and `kept` on the list (false when its read fails), the timeline and the job's page.
- [x] Slice 2 web (`queue-actions.test.ts`, `job-page.test.ts`): when the buttons show and their
  words.

- [x] Slice 3 (`applications.test.ts`): the Queue view's order: starred, then freshest being
  prepared, then waiting for an OK; a sent application is left out.

## Failure modes

- **The job read fails.** The page shows `Unreadable` ("This job can't be read right now.
  Nothing is lost.") with Try again.
- **The why read fails.** The page shows the score without a why.
- **The id isn't a uuid, or the job isn't Paul's.** The page says that job doesn't exist.

## Observability

- A `db.job.detail_read` span.
- The API's own `api.request` span.
- No event: the page is read-only.

- **Slice 2: Remove races a package or answer being filed.** A run may finish a package or an
  answer just after Remove closed the application's open requests. Filing takes the application's
  row lock (`refuseRequeuedRound` for packages, `fileDraft` for answers) and refuses a withdrawn
  application, so nothing new waits in To approve for a job Paul removed. The run's refused filing
  is its own letter, as any Gate refusal is.
- **Slice 2: the move fails.** Remove answers 503. A second click finishes it, since the move and
  the closing of requests each replay. A request Paul already decided is left as it is.

## Out of scope

- Editing a job.
- Showing which resume line backs a requirement (`jobs why` keeps that).
- Showing the description as HTML.

## Open questions

None for slice 1.
