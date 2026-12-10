# NS-409: duplicates do no repeated work

Status: draft
Requirements: SRC-006 (one job per role), APPLY-001
Rules that apply: ADR-0016 (autonomous lane), ADR-0033 (job embeddings), `.claude/rules/db.md`,
`.claude/rules/web.md`. Issue #980, parent #794.

## Why
Northstar can save two copies of one role: the same opening posted on two job sites, or reposted
with new wording. Job embeddings (NS-129) already notice and store such a pair as a duplicate
suggestion, but the queueing rule ignores it. So when Paul has applied to one copy, Northstar
tailors his resume again, fills in the form again and asks for his OK again on the other.

## Behavior
- The queueing rule (`readQueuePass`, `queueReadyJobs`) leaves out a job that a stored duplicate
  suggestion pairs with a job Paul already applied to. It counts that job as `duplicate`, the same
  way as `sameCompany`.
  - A pair Paul marked "Not the same job" (`job_duplicate_dismissal`) doesn't count.
  - An application closed as rejected or withdrawn (the terminal statuses, as NS-354 reads them; a ghosted one can revive, so it still counts) doesn't count.
- The new read is `readDuplicatesOfApplied` (`packages/db`, read-only, ids only). For each such job
  it gives the job applied to and its application.
- Jobs (the list and "Added by you") and the job's own page (`/jobs/<id>`) say: "Looks like the
  same role as <title> at <company>, which you already applied to." The line links to that
  application. The title and company come through the API's `postingText`.
- "Prepare an application" still queues the job: Paul's pick is the override.
- Nothing is merged, edited or deleted.
- The shingle rule (`findDuplicate`'s content match) already merges such postings into one job at
  ingest. It never leaves two jobs to hold apart, so this ticket adds no second copy of it.

## Acceptance criteria
- [ ] A ready queue-band job suggested as a duplicate of an applied job is not queued, and the pass
  counts it as `duplicate`.
- [ ] After "Not the same job", or once the other application is closed, the job is queued again.
- [ ] `GET /jobs` and `GET /jobs/detail` answer `duplicateOf`: the applied job's title, company and
  application id, or null. It is null for a job that has its own application.
- [ ] Jobs and the job page word it and link to `/pipeline/<id>`. The plain-words and readability
  tests pass.
- [ ] db, pipeline, api and web pass lint, typecheck and tests.

## Failure modes
- The duplicate read fails: the queue pass fails as it does today for its other reads, and the
  next pass tries again.
- On Jobs, a failed read leaves `duplicateOf` null and the rest of the list renders.

## Observability
`QueueResult.duplicate` is counted with the pass's other counts. No new event: holding a job
back writes nothing, as `sameCompany` doesn't.

## Out of scope
- Merging duplicates.
- Hiding them from Jobs.
- Duplicates by any other rule than the stored suggestion.

## Open questions
None.
