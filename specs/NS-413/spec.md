# NS-413: resume tailoring you can see and steer

Issue: #976 (agent-filed, `Parent: #794`). Requirements: TLR-002, TLR-003, APR-002, UX-014.
ADRs: ADR-0004 (no fabrication), ADR-0002 (the Gate), ADR-0016 (autonomous lane).

Status: slice 1 in progress.

## Why

Paul approves every reworded resume himself, and he should be able to see why a tailored resume
can be trusted: where each line came from and which checks it passed. He also wants the CLI's
`profile tailor --drop` in the app, plus pinning or leaving out a line.

## Slice 1: show where each line came from (read-only)

- `readPackageResume` (`packages/db`) also gives the import's lines by atom id (the newest
  accepted edit, else the imported line, as the tailor reads them), its roles, and whether the
  stored version passed `validateTailoredResume` when it was saved. `readJobResume` gives the same
  view for the resume a job sends now (`readUsableTailoredResume`).
- `pdfPageCount` (`packages/profile`) counts a stored PDF's pages; a file that won't load is
  unknown, never one page.
- The API's `GET /approvals/resume` also answers `sections` (each line with the resume lines it
  cites, word for word, hidden characters removed, never cut; a projects line is its own line) and
  `checks` (`onePage`, `fromYourResume`, `factsUnchanged`, each only when it holds; unknown or
  failed is false or null). New `GET /jobs/resume?jobId=` (session only) answers the same for a job.
  Never an atom id, score internals, contact details or the apply URL.
- The web app's "Show the resume" shows a badge per passed check and, behind "Where each line came
  from", every line with its source quoted. The job page (`/jobs/<id>`) has "Your resume for this
  job" with the same preview.

### Acceptance

- [x] A line's source is the resume line it cites, as the tailor read it.
- [x] No badge claims a check that failed or couldn't be made.
- [x] No atom id reaches the browser.
- [x] The job page shows the resume the job sends now, and nothing for a refused tailoring.

## Slice 2: let Paul steer it

Paul steers one job's resume from the job's page ("Your resume for this job"):

- **Leave off a skill** Northstar added for this job (only an added one: his own skills stay, TLR-003).
- **Always keep a line** of his resume: never dropped to fit the page.
- **Leave a line out**: never on this job's resume.

Storage: no migration. Each save is one `resume.choices_set` event by `user` on `job:<id>`, the newest
current (`setResumeChoices`, `readResumeChoices`, `packages/db`). Its payload is atom ids and the
SHA-256 of each left-off skill's lowercase name, never resume text; the feed line counts them.

Tailoring: `tailorResume` takes `keep` and `leaveOut` (a kept line is the last dropped to fit, a left-out
one never shown); `tailorForJob` takes an optional `readChoices` port and drops the added skills whose
name hashes match. Choices that name lines of an older resume import, or a skill this job no longer adds,
are ignored. A resume shaped by choices is never reworded by Claude (as with `profile tailor --drop`):
it is built from his own lines, so NS-407's `reworded_resume` rule never applies to it.

The worker's tailor, `profile tailor` and the API bind `readChoices`. The API's `GET /jobs/resume/choices`
(session only) offers each line of the import with its id (a form value only, never shown on the page)
and its state, and each added or left-off skill with its hash. It reads the job's newest checked version
even after a refusal (`readJobResume`'s `evenIfRefused`), so choices that made a page fail can always be
seen and changed. `POST /jobs/resume/choices` (one save at a time) checks every id against what it
offered, stores the choices, and tailors the job again at once, answering `tailored`, `invalid` (the
choices are stored, but the new page failed its own check, so nothing new is saved and the job's
packages stop until Paul changes them) or `refused`.

A package already waiting in To approve keeps the resume it was filed with (the Gate pinned its PDF).
Its answers can't be edited after a steer (the Gate requires the job's newest PDF on an edit); the page
says so and points to turning it down and preparing it again. Re-filing it as an edit is a later slice.

Acceptance:
- [x] A kept line stays on a page that would otherwise drop it; a left-out line never shows.
- [x] A left-off added skill is gone; a choice naming an unknown line or skill is refused by the API.
- [x] Choices made in the app survive the worker's next tailoring of the job.
- [x] A resume with choices is never reworded.
- [x] The job page offers the choices in plain words and reloads the preview after a save.

## Decisions made without Paul

- Slice 2: choices stored as events (no migration); the waiting package is not re-filed yet.
- Slice 2: atom ids now reach the browser as form values on the choices form (never shown), as
  the thesis page's ticks do: the form must name the lines Paul chose. Slice 1's views still send none.
- Slice 2: diff over ~300 lines (one feature end to end across profile, db, api, worker and web).

- Diff over ~300 lines across db, api, profile and web (one read-only feature end to end).
- The one-page check counts the stored PDF's pages at read time (pdf-lib, already a dependency)
  rather than storing a count: no migration.
