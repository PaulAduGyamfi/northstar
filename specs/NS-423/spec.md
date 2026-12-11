# NS-423: invariant fixes from the audit

Status: draft
Issue: #1009 (agent-filed). Parent: #794.
Requirements: APPLY-003, APPLY-004, INB-007, RPL-002, RES-006, NFR-SEC
Rules that apply: ADR-0002, ADR-0017, ADR-0025, ADR-0034, ADR-0050; `.claude/rules/db.md`, `.claude/rules/worker.md`

## Why
The read-only audit of 2026-12-10 (core invariants slice) found five small gaps. None sends
anything Paul didn't approve. Each wastes his time, records the wrong thing or leaves an
invariant to convention only.

## Behavior
1. **Oracle jobs wait while the Google reads aren't set up.** An Oracle posting's code sign-in
   needs the stored read grant (`oracleStepsPorts`, unbound when `config.googleReads` is null).
   Without it, the starter's queue no longer takes an Oracle job: it counts as one it can't
   prepare, like a prohibited site (`oracleWaitsForReads` in `packages/pipeline`, bound by the
   worker's `starterMayOpen`). Once the reads are set up, the next pass queues it. Jobs says why
   (`notQueued: "needs_google"`, the API's `needsGoogle` port, the same rule): "Northstar will
   prepare this job once Gmail and Calendar are connected." Workday account sites are already held
   back (`ACCOUNT_WALL_FORMS_READY = false`).
2. **A rule-sent general-filler application is recorded as sent by a rule.** `submitGeneric`'s
   moves carry `submittedVia: "auto"` for a policy decision (the built-in "Your profile only"
   rule) and `"approved"` for Paul's, as `submitApplication` does.
3. **The general filler files from what is stored when it files.** `requestGenericPackageApproval`
   derives the package (contact, settings, banked answers, `profileOnly`) inside its filing
   transaction, as `requestPackageApproval` does, so no earlier, separate read feeds the facts a
   rule acts on. (Under READ COMMITTED a commit between the reads and the filing can still land;
   the commit-time `approval_policy_profile_check` is the backstop, as for the deterministic path.)
4. **One approval, one Gmail draft, even after a stall.** The draft writer has an overall budget
   from its claim (`DRAFT_WRITE_BUDGET_MS`, 2 minutes, well under the 5-minute claim lease). Past
   it, it creates nothing and answers `InProgress` with the lease's end, so a later run takes the
   lapsed claim, looks for the marked draft and writes at most one.
5. **History tables refuse edits.** `fit_score`, `search_preference` and `job_source` get
   `*_reject_change` triggers (migration 0161): no code edits or deletes them, and now the
   database refuses it too. Test setup that edits a row uses `session_replication_role = replica`,
   as other tests do; CHECK constraints still fire there, so the method CHECK test keeps its
   assertion.

## Out of scope
- Paul's own "Prepare an application" on an Oracle job while the reads aren't set up still files a
  package that stops at send with `OracleNotBuilt` (a visible letter). Moving that stop to prepare
  needs a new reason code and its words; a follow-up if he wants it.

## Tests
- The starter's queue leaves an Oracle job out while the reads aren't set up and takes it once they are.
- A policy-approved general filler submission's move to `submitted` carries `submittedVia: "auto"`.
- A setting changed while a generic package is filed is read inside the filing transaction.
- The draft writer creates nothing past its budget and answers `InProgress` at the lease's end.
- Updating or deleting a `fit_score`, `search_preference` or `job_source` row is refused.
