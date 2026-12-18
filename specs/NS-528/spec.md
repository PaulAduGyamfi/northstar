# NS-528: Let a board poll add its ATS source to a provider-first job

Status: draft
Issue: #1300 (Parent: #1289)
Requirements: SRC-006 (sources), SRC-010 (liveness); the job-data provider's terms §9.7 and §9.8
Rules that apply: ADR-0012 (append-only), `.claude/rules/db.md`, `.claude/rules/gateways.md`

## Why
NS-515 saves a provider posting under the URL the provider returned. When that URL is the ATS
posting's own (Greenhouse, Lever, Ashby…), a later board poll of the same posting matches the stored
provider source by URL and stores nothing. The job stays provider-only, so:
- the liveness check never reads it;
- after 30 days it is pruned (its text erased) and reads closed, though the employer's posting may
  still be live.

## Behavior
- **Uniqueness per kind.** URL uniqueness on `job_source` becomes per kind (migration 0187):
  - one employer source (any method but `provider`) per candidate and URL;
  - one provider source per candidate and URL.

  An employer source and a provider source may share a URL.
- **Saving an employer source** (`saveIngestedJob`, method other than `provider`):
  - when it matches only provider sources (by URL), it is added to that job (`merged`, one
    `job.merged` event);
  - a match on an employer source is `unchanged`, as before.
- **Saving a provider source:** any match (employer or provider) is still `unchanged`. A posting
  already found on its board never gets a provider source, so a takedown can't touch it.
- From then on the job has an employer source:
  - the liveness check reads it (an `ats_api` source with its posting id);
  - pruning skips it;
  - a takedown leaves it open (NS-515's "found another way").
- **Readers that join sources by URL** keep one row per job: the LinkedIn alert link reader and
  `employerSourceJobs` look at employer sources only.

## Acceptance criteria
- [ ] A board poll's save of a URL stored only as a provider source adds an `ats_api` source to that
  job and answers `merged`.
- [ ] That job is then read by the liveness check, never pruned, and stays open after a takedown.
- [ ] A provider save of a URL an employer source holds stores nothing (`unchanged`).
- [ ] Two employer sources, or two provider sources, with one URL are still refused by the database.
- [ ] `employerSourceJobs` gives one hit for a job holding both sources.
- [ ] `packages/db` and `packages/sources` checks pass; `db:generate` reports no changes.

## Failure modes
A database refusal surfaces to the caller as before. The board poll counts a failed save
(`saveFailed`) as it does today.

## Observability
The existing `job.merged` event (method and source count only).

## Out of scope
The provider client (NS-514) and changes to how the provider's own postings are deduped.

## Open questions
None.
