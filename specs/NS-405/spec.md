# NS-405: A job queue Paul can inspect, trim and star

Status: slice 1 built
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
  - the posting's description as plain text lines.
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

### Slice 2: queue actions (to come)

- **Remove from queue.** It moves a queued or preparing application to `withdrawn` by `user`
  with reason code `removed_by_you`, through `transitionApplication`, and closes any open Gate
  request. The queueing rule never takes that job again: a job's one application already blocks it
  (`application_one_per_job`).
- **Keep.** A star by `user`, stored as an event only, that moves the application to the front of
  the starter's order.

### Slice 3: a Queue view in Applications (to come)

Queued and preparing applications in the order they'll go, with Remove and Keep.

## Acceptance criteria

- [x] `readJobDetail` reads one job's fields, newest score, closed state and application, and
  nothing for another candidate (`packages/db`, `fit.test.ts`).
- [x] `GET /jobs/detail` answers 401 with no session, 404 for a job that isn't Paul's, 400 for a
  bad id and 503 without the database's message. It gives the description as plain lines and
  drops a link that isn't https (`apps/api`, `jobs.test.ts`).
- [x] The page words pay, state and application, and Jobs, the peek drawer and the page agree on
  the job's address (`apps/web`, `job-page.test.ts`).
- [x] The plain-words and readability tests pass on the new page's words.

## Failure modes

- **The job read fails.** The page shows `Unreadable` ("This job can't be read right now.
  Nothing is lost.") with Try again.
- **The why read fails.** The page shows the score without a why.
- **The id isn't a uuid, or the job isn't Paul's.** The page says that job doesn't exist.

## Observability

- A `db.job.detail_read` span.
- The API's own `api.request` span.
- No event: the page is read-only.

## Out of scope

- Editing a job.
- Showing which resume line backs a requirement (`jobs why` keeps that).
- Showing the description as HTML.

## Open questions

None for slice 1.
