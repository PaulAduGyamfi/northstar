# NS-374 robustness finding 6: Jobs says why a strong match wasn't queued

Status: done (autonomous lane, ADR-0016)
Issue: #794 (NS-374, "Robustness bar before add-ons"), finding 6 of the 2026-12-10 robustness pass
Requirements: UX-014 (why a job is where it is), RES-007 (never a silent drop), MAT-003
Rules that apply: ADR-0016, AGENTS.md (plain words on screen, `readability.ts`)

## Why
The queueing rule leaves out some jobs in the queue band:
- **No package can be built** (`preparableKind` null: Lever, SmartRecruiters, Workable, Workday,
  or a page the filler may not open), counted as `cantPrepare`.
- **Older than `MAX_QUEUE_AGE_DAYS`** (30 days), counted as `tooOld`.

The pass only counts them. Jobs shows such a strong match with no application and no reason, so
it looks as though Northstar is about to apply when it never will. NS-354's "You already applied to
this company" already covers the third rule.

## Behavior
- **The API.** `GET /jobs` gives each ranked job and each job under "Added by you" a `notQueued`
  code: `cant_prepare` or `too_old`, or null. It is set only for a ready job whose newest score is
  in the queue band, with no application and no open application at the same company (that one has
  its own line).
- **`cant_prepare`.** It comes from `readCantPrepare` (`packages/db`, read-only): the given jobs
  `preparableKind` refuses, with the queue's own `mayOpen` (`queueMayOpen` over `termsFor` not prohibited, so Workday account-wall pages count too) and the same
  source order as the pass.
- **`too_old`.** The job's age is over `MAX_QUEUE_AGE_DAYS` days, the queue's own constant.
  `too_old` wins when both apply, as the pass checks age first.
- **A failed read** leaves every `notQueued` null: the page shows no reason rather than a wrong one.
- **Jobs.** The page words each code under the job in the same place as NS-354's line, saying
  Paul can still prepare it or apply himself. "Prepare an application" stays.

## Acceptance criteria
- [x] A queue-band Lever job with no application reads `cant_prepare`, and a Greenhouse one null (test).
- [x] A queue-band job over 30 days old reads `too_old` (test).
- [x] A job with an application, one at a company Paul applied to, or one outside the queue band
      reads null (test).
- [x] A failed read leaves `notQueued` null and the list still answers (test).
- [x] The web words each code in plain, short sentences that pass the readability test (test).

## Decisions made without Paul
- None so far: no migration, no new dependency.
