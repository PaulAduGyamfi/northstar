# NS-537: Keep provider-supplied text out of append-only tables

Status: built
Issue: #1301 (Parent: #1289). Paul's decision, 2026-12-18: option 3.
Requirements: the job-data provider's terms §9.8; SRC-006
Rules that apply: ADR-0012 (append-only), `.claude/rules/db.md`

## Why
A takedown notice (NS-515) erases a provider posting's text from the `job` row. Copies of that text
could also sit in three append-only tables, and erasing them there would mean weakening their
triggers. Paul chose to never store provider-supplied text in those tables at all, filtering it at
write time. A takedown then never needs to touch history.

## Behavior
- **Provider text.** A job's text is provider-supplied when its first source (oldest read, then
  id) is a provider's: a merge never changes a job's fields, so that source wrote them. This is
  `hasProviderText` and `providerTextSql` in `packages/db/src/provider-text.ts`.
- **Company snapshots.** `readSnapshotJobs` leaves such jobs out, so the snapshot builder never
  quotes their description or title, and `saveCompanySnapshot`'s check refuses any line citing one.
- **Fit scores.** `saveFitScore` stores such a job's evidence with each `matched[].requirement` and
  `unmatched[].requirement` blanked; kinds, atom ids and counts are kept. The jobs page already
  drops empty requirement lines and still shows the counts.
- **Tailored resumes.** `saveTailoredResume` stores such a job's `resume.notClaimed` notes as a fixed
  sentence each, and its `score.keywords.missing` blanked, before the content hash, so counts
  survive and a repeat save still stores nothing.
- **Resume audits.** `readAuditInput` leaves such jobs out, so their requirement lines never become
  `resume_audit` targets or `resume_audit_suggestion` keys and messages.
- **Drafted cover letters.** `saveDraftedCoverLetter` stores such a job's draft with no model
  follow-ups, which could quote the posting's requirements.
- **Rewording reuse.** `rewordOrReuse` (`packages/profile`) takes the not-claimed notes from the
  fresh page when it re-checks a stored rewording. The notes are code's finding, never the
  model's. Without this, a provider job's scrubbed notes would never match, and every rerun would
  pay for a new rewording.
- A job first found on its board keeps today's behavior, even if a provider's source joins later.
- No trigger is weakened and no migration is needed.

## Acceptance criteria
- [x] `hasProviderText` is true for a provider-first job and false for a board-first job with a later provider source.
- [x] `readSnapshotJobs` never offers a provider-first job.
- [x] `saveFitScore` stores a provider-first job's evidence without requirement lines; a board job's as given.
- [x] `saveTailoredResume` stores a provider-first job's notes and missing keywords without the posting's lines; a board job's as given.
- [x] `readAuditInput` never takes a provider-first job's requirements as targets.
- [x] A stored rewording with scrubbed notes is reused with no model call, and a repeat save stores nothing.
- [x] A provider job's drafted cover letter keeps no follow-ups.
- [x] `packages/db` and `packages/profile` checks pass.

## Failure modes
The extra read happens inside the writers' own work. A database error fails the save as before.

## Observability
No new events; the existing events already carry no posting text.

## Out of scope
- Rewording a provider job's text for display. The job row still shows it until a takedown erases it.
- **Remaining copies, recorded as choices:**
  - `job_form` labels come from the employer's own form page, not the provider.
  - `job_embedding` stores a vector and a hash, never text. A vector can be partly inverted, but
    it holds no readable text.
  - A drafted cover letter (`cover_letter`, its PDF) names the job's title, which a takedown
    keeps by design (NS-515: a ready job and its application history need it). Its body is held
    to cited evidence.
  - `tailored_resume.validation` is stored only when validation passed, so it holds no failure
    terms.
  - The approval card lists one fixed "not claimed" sentence per note for a provider job, so the
    count stays visible. The repetition is accepted.
- **Rows stored before this change.** Provider jobs could reach these tables from NS-515 and
  NS-527's provider poll until now. Rows already stored can't be erased without touching
  triggers. That matters only if the provider poll ever ran with real data. If it did, that is a
  separate decision for Paul.
