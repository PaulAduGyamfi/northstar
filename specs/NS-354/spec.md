# NS-354: Skip jobs at companies Paul already applied to, and show them

Status: in review
Issue: #716 (agent-filed, Parent: #493)
Requirements: MAT-003, APPLY-001, UX-014
Rules that apply: `.claude/rules/db.md`, `.claude/rules/web.md`, AGENTS.md product rules
("Code decides, the model drafts", "Fail small")

## Why
Paul (2026-12-09): before tailoring or any model call, the queueing rule should skip a ready job
at a company where he already has an open application. It is not queued automatically; Jobs shows
it as "You already applied to this company", with "Prepare an application" to override.

## Behavior
- An **open application** is one whose status isn't terminal (`isTerminal`, `packages/domain`):
  anything before closed.
- A job is **at a company Paul applied to** when it has no application of its own and its company
  has an open application for another of his jobs (same `company_id`).
- The queueing rule (`readQueueCandidates`, `packages/db`) leaves such a job out, so nothing is
  tailored, read or sent to a model for it. Once the other application closes, the job can be
  queued again on a later pass. Of several new jobs at one company in one pass, only the freshest
  is queued (`readQueuePass`); the pass's result counts every job held back (`sameCompany`).
- `GET /jobs` marks each such job, in the ranked list and under "Added by you"
  (`appliedAtCompany: true`); the page says "You already applied to this company." beside it and
  keeps "Prepare an application", which queues it anyway (`queueJobForUser` is unchanged: Paul's
  own pick is the override).

## Plan
1. `packages/db`, `queue-read.ts`: `readJobsAtAppliedCompanies` (read-only, ids only) and
   `readQueueCandidates` leaving them out. No migration.
2. `apps/api`, `jobs.ts`: an optional `appliedCompanies` port; `appliedAtCompany` on each job and
   added row (false when the read fails, so the list still shows). Wired in `bin.ts`.
3. `apps/web`, `src/jobs.ts` and the Jobs page: the line, with the button kept.
4. Docs: AGENTS.md, `.claude/rules/db.md`, `.claude/rules/web.md`.

## Acceptance criteria
- [x] A ready, queue-band job at a company with an open application isn't queued.
- [x] Once that application is closed, the job is queued again.
- [x] A job at a company whose only application is closed is queued as before.
- [x] Jobs marks the job and still offers "Prepare an application".

## Out of scope
- Matching companies by name across different company rows (only the same stored company).
