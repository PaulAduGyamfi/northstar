# NS-564: A per-site daily limit for the built-in rule's sends

Status: plan approved and ADR-0095 accepted, with Ashby at 2 (Paul, 2026-12-19). Issue: #1432. Parent: #1405 (NS-551, Slice 2).
Requirements: APPLY-004, APPLY-007, RES-008, OBS-001.
Rules that apply: ADR-0050, ADR-0093, ADR-0095 (Accepted). It replaces the plan branch's
ADR-0091 draft. Also `.claude/rules/db.md` (the Gate's daily limit, NS-326).

## Why
Since NS-552 the built-in "Your profile only" rule sends only on a job site Paul switched on. The
only bound on how many it sends is the rule's own 25 a UTC day (`PROFILE_RULE_MAX_PER_DAY`), shared
by every site.
- NS-551 wants the Ashby canary bounded per site before it runs.
- Paul's decision 2 (2026-12-19): an admitted site starts at 5 a day, raised only as its
  verified-submit rate proves out.

## What changes
1. **The limits (domain).**
   - `PROFILE_SITE_DAILY_LIMIT` in `packages/domain/src/approval.ts`: one whole number per
     `ProfileSite`: Greenhouse 5, Lever 5, Ashby 2 for its canary (Paul, 2026-12-19).
   - A test holds each at or under `PROFILE_RULE_MAX_PER_DAY`, so the 25 stays the ceiling
     (APPLY-007).
2. **The rule checks it (domain).**
   - `evaluateProfileRule` takes how many approvals the rule made today on the package's site.
   - It fails a new condition, `site_daily_limit`, once that count reaches the site's limit.
   - The existing `daily_limit` (25 across all sites) stays.
3. **The Gate counts it (db).**
   - `policyApprovalsToday` gains an optional site.
   - With a site, it counts only the "Your profile only" decisions whose request's stored facts
     name that site (`r.facts->>'site'`). As now: today's UTC date by the Gate's clock, no undo,
     and under the candidate's row lock, so two filings can't both pass the limit.
   - The site comes from the Gate's own stored facts (NS-552), never a caller.
4. **Status says why.**
   - `auto-submit-blocker-read.ts` reports `site_daily_limit` for a profile-only package held by
     it. That part runs the same evaluator with the same count, read per site.
   - The web words it: "Today's limit for sending by itself on this job site was reached."
5. **Docs.** ADR-0095; a `.claude/rules/db.md` note; `docs/history/tickets.md`. The gateway's
   send-time checks don't change: the limit is the Gate's alone.

## What doesn't change
- No migration and no table. Facts already store the site.
- The database trigger isn't changed. Like the 25, the count is held by the Gate under the
  candidate's lock (NS-326), not at commit.
- Paul's own approvals and his saved rules are not counted and not limited by it.
- The per-ATS pacing, the 25 a day, the undo window, the switches and the breakers are unchanged.
- An approval held back at send and sent later still counted on the day it was approved. That
  fails toward fewer sends.

## Settled
- **The Ashby number:** 2 a day for its canary (Paul, 2026-12-19); Greenhouse and Lever start at 5.

## Acceptance criteria
- [ ] `evaluateProfileRule` declines with `site_daily_limit` at the site's limit and approves one
      under it. The 25-a-day `daily_limit` still applies on its own.
- [ ] Every value of `PROFILE_SITE_DAILY_LIMIT` is a whole number from 1 to
      `PROFILE_RULE_MAX_PER_DAY`.
- [ ] PGlite tests for the Gate:
  - the package past a site's limit in a UTC day waits for Paul (the sixth on Greenhouse, the
    third on Ashby);
  - a package on another admitted site is still approved;
  - an undone approval doesn't count;
  - Paul's own approvals don't count.
- [ ] Status shows `site_daily_limit` for a package held by it.
- [ ] Every check passes in each touched package.

## Failure modes
- The count read is inside the filing transaction: a failure fails the filing, which retries. It
  never counts as under the limit.
- Missing facts or a missing site already fail `site_not_admitted` (NS-552).

## Observability
- The Gate records a package the limit holds as waiting for Paul, with no rule decision, as it
  does for the 25; Status (`site_daily_limit`) says which limit held it.
- Status shows the reason. Codes only.

## Out of scope
- The "approaching the limit" alert. ADR-0095 requires it before any limit is raised above 5.
- The per-site breaker (Slice 3).
- A Settings control for the limits.
