# NS-338: Show where a job you added went

Status: slices 1 (#677) and 2 (#683) merged; slice 3 in review
Issue: #659 (agent-filed, Parent: #493)
Requirements: SRC-001, UX-014, OBS-001
Rules that apply: `.claude/rules/db.md`, `.claude/rules/web.md`, AGENTS.md product rules
("Untrusted text is data", "If it isn't in the feed, it didn't happen")

## Why
Paul, testing the beta (2026-12-03): "I added a job via link. It says it was added, but where did
it go? … I don't see it anywhere."

Why it can vanish today (`GET /jobs`, `apps/api/src/jobs.ts`):
- Only `ready` jobs are listed: a job saved as a **draft** (no title or company read) never shows.
- Only jobs whose posting isn't known closed (`readScorableJobs`) are listed.
- The list is the top 100 by freshness × fit (`queueScore`): an older or low-scored job can fall
  **past the cut**, and an unscored one ranks low.
- A `?role=` filter hides every other role family.
- Nothing records that Paul added a job himself: every ingest is the same path.

## Behavior
- When Paul adds a job ("Add a job you found", `POST /jobs/add`) and it is saved or already
  saved, Northstar records once that he added it: one `job.added_by_you` event on the job (ids
  only, keyed per job, by `user`; feed "You added a job").
- Jobs lists every job Paul added at the top, under "Added by you", whatever its status, score,
  role or place in the ranking: newest first, at most 50. Each row shows its state in words:
  ready (with its score, or "Not scored yet"), "Northstar couldn't read its title or company", or
  "The job posting has closed". A ready job keeps its place in the ranked list too.
- After a save, the answer says where the job is and takes Paul there: a "See it in Jobs" link to
  that job's row (`/jobs#job-<id>`), which is outlined. A draft's answer says "Northstar couldn't
  read its title or company. It is under Added by you in Jobs." with the same link; slice 3 lets
  Paul fill them in there.
- Paul fills a draft's title and company in the app through `setJobField` (the CLI's `jobs set`
  write path); once both are there the job becomes ready and is scored.

## Slices
1. **API and storage (no migration).**
   - `packages/db`: `recordJobAddedByUser` (one `job.added_by_you` event, keyed
     `job.added_by_you:<jobId>`; a repeat stores nothing; its fixed reason "You added a job" is the
     feed line, so no template) and `readJobsAddedByUser` (ids and when each was first added,
     newest first, at most 50). The API joins each job's status, title, company, fit and whether
     its posting is closed from the readers it already uses.
   - `POST /jobs/add` records it on `saved` and `already_saved`, and answers `draft: true` for a
     job without a title or company. A failed record never fails the save (its class on the span).
   - `GET /jobs` answers `added`: those jobs, field by field through `postingText`, each with
     `state` (`ready`, `draft`, `closed`), its fit or null, its application and link; null
     when that list can't be read, so the ranked list still shows.
2. **Web.** Jobs' "Added by you" section, each row with its state in words and an `id` anchor,
   highlighted when the page opens on it; the add form's answer links there ("See it in Jobs", or
   the draft's line).
3. **Fill a draft in the app.** `POST /jobs/fill` (session only; each value trimmed, 1–200
   characters, no hidden characters) fills a draft only, through `fillDraftJob` (`packages/db`:
   one transaction under the job's row lock, company then title through `setJobField`, so `job.draft_completed` is written once; a job
   that isn't a draft is refused, `409 not_draft`), then one scoring pass whose failure never
   fails the fill. The draft's row has "Add its title and company" (`FillDraftForm`), which
   checks both values first and reloads the page after a fill.

## Acceptance criteria
- [x] A ready, scored job Paul added is listed under `added` with `state: ready` and its score.
- [x] A ready job not scored yet is listed with `fit: null`.
- [x] A draft is listed with `state: draft`, and `POST /jobs/add` answers `draft: true`.
- [x] Adding an already saved job records nothing twice and still lists it.
- [x] A job Paul added that ranks past the top 100 still shows under `added`.
- [x] After a save the page links to the job's row (slice 2).
- [x] Paul can fill a draft's title and company in the app (slice 3).

## Out of scope
- Marking jobs Paul saved with the browser extension (a follow-up: the same event from its
  capture endpoints).
- Changing the ranking itself.
