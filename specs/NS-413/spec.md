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

## Slice 2: let Paul steer it (later PR)

Turn off an added skill, pin a line or leave one out, stored per job; `tailorForJob` runs again
with his choices, and a changed resume re-files the waiting package as an edit through the Gate's
edit path. Needs a place to store the choices (a migration, or events): ask the orchestrator before
taking the migration lane. Fit with NS-407: a resume shaped only by Paul's choices is built from
his own lines; a reworded one still needs his click (`reworded_resume`).

## Decisions made without Paul

- Diff over ~300 lines across db, api, profile and web (one read-only feature end to end).
- The one-page check counts the stored PDF's pages at read time (pdf-lib, already a dependency)
  rather than storing a count: no migration.
