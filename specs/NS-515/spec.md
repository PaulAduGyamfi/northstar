# NS-515: Store provider posting IDs, honor takedowns and prune expired postings

Status: draft
Requirements: SRC-006 (sources), SRC-010 (liveness); the job-data provider's terms §9.7 and §9.8
(`docs/job-data-apis-terms.md`)
Rules that apply: ADR-0012 (append-only), ADR-0003, `.claude/rules/db.md`, `.claude/rules/gateways.md`

## Why
Parent #1257, workstream 3 part 2. NS-514 (#1288) builds the client for a paid job-data provider's
career-site endpoints. Its terms require two things of the stored data:
- §9.8: on a notice, stop showing a posting within 30 days, and erase personal data in it within
  30 days.
- §9.7: never use the boards or companies in its results to collect postings ourselves, so they
  never reach discovery or the watchlist.

## Behavior
- **Provenance.** A job source read from the provider records the provider and the provider's own
  posting ID, scoped by `candidate_id` (new nullable columns on `job_source`, both or neither, one
  row per candidate, provider and posting ID). The source's existing `fetched_at` is when it was
  read. The method is `provider`.
- **Saving.** `storeProviderPosting` (`packages/sources`) saves a provider posting through the same
  dedupe and write path as every other source, and never calls discovery: its type takes no
  discover port, and it drops one passed anyway.
- **Takedowns.** `deleteByExternalProviderId` (`packages/db`) takes a provider, a posting ID and a
  reason (`objection` or `personal_data`):
  - It records one removal for the posting (append-only `provider_posting_removal`). A repeat
    stores nothing.
  - From then on the job reads as closed everywhere closure is read (`readClosedJobIds`,
    `isJobPostingClosed`): it leaves Jobs, scoring and the queue, the Apply Gateway refuses it, and
    the next liveness pass withdraws an application that hasn't gone out.
  - For `personal_data`, it also erases the job's own posting text (description, requirements,
    nice-to-haves).
  - Nothing is hard-deleted. A job with an application keeps it and its whole history.
  - One `job.provider_removed` event carries ids and the reason only.
- **Pruning.** `pruneExpiredProviderPostings` handles a job whose every source is the provider's,
  which has no application, no removal yet, and whose first read is over
  `PROVIDER_RETENTION_DAYS` (30) ago (a provider-only job has no ATS source for the liveness check
  to read, so age is the rule; a job that old is past the freshness window anyway). It erases the job's text and records a removal (`expired`).
  The worker runs it after each hourly liveness pass, and its span carries counts only. A failure
  never fails the liveness pass.

## Acceptance criteria
- [ ] A provider source stores its provider and posting ID; half of the pair is refused by the
  database.
- [ ] A takedown hides the job (it reads closed) and a repeat stores nothing.
- [ ] A `personal_data` takedown erases the job's text, and an application on it keeps its status
  and events.
- [ ] Pruning takes only provider-only, unapplied jobs past the window.
- [ ] `storeProviderPosting` never calls discovery, even when the posting names boards, and adds no
  watch.
- [ ] `packages/db`, `packages/sources` and `apps/worker` checks pass.

## Failure modes
- Database refusals surface to the caller as errors. A prune failure is logged by class on its
  span and never fails the liveness pass.

## Observability
`job.provider_removed` event (ids, reason, whether text was erased); `provider.prune` span (counts).

## Out of scope
- The provider client and its ingest loop (NS-514 and later).
- A UI or CLI to enter a notice.
- Erasing copies of posting text that append-only tables already hold (see Open questions).

## Open questions
- Append-only tables keep copies of some posting text: company snapshot quotes, fit evidence and
  tailored resume notes. Erasing those would need a trigger to be weakened, which this ticket
  forbids. Paul's decision.
