# ADR-0095 — A per-site daily limit for the built-in rule's sends

**Status:** Accepted, with Ashby at 2 (Paul, 2026-12-19, "Accept, Ashby at 2") · **Date:** 2026-12-19 · **Amends:** ADR-0050 · **Uses:** ADR-0093,
APPLY-007 · **Replaces the draft:** ADR-0091 (NS-551 plan branch). That draft was written
before NS-552 and assumed a second policy and a new counter in `claimSubmission`. Paul accepts
this record; an agent can't (ADR-0016 item 6).

## Context
After NS-552 (ADR-0093) the built-in "Your profile only" rule approves only on a job site Paul
switched on. Its only daily bound is its own:

> The rule's own daily limit is 25 (`PROFILE_RULE_MAX_PER_DAY`), counted with today's other package
> approvals by a policy.
> — `docs/adr/0050-send-applications-built-only-from-pauls-own-details.md`

> APPLY-007 | M | P1 | Human-paced execution. Submissions run at realistic pacing, one at a time
> per ATS domain, with daily caps (configurable; default 25/day) to protect the user's reputation
> and inboxes.
> — `docs/requirements/03-auto-apply.md`

The real reputation risk is per employer site, not the total.
- NS-551 needs the Ashby canary bounded per site before it runs.
- Paul's decision 2 (2026-12-19): "an admitted site starts at 5/day and is raised only as its
  verified-submit rate proves out".
- Paul's decision 3: count by job site.

## Decision
1. **One limit per site, under the 25.** `PROFILE_SITE_DAILY_LIMIT` (`packages/domain`) gives
   each `ProfileSite` a whole number: Greenhouse 5, Lever 5, and Ashby 2 for its canary (Paul,
   2026-12-19). A test holds
   each between 1 and `PROFILE_RULE_MAX_PER_DAY`: the 25 stays the ceiling, and the rule's
   `daily_limit` keeps applying across sites.
2. **Counted at the Gate, like the 25.**
   - `evaluateProfileRule` fails `site_daily_limit` once the rule has made the site's limit of
     approvals that UTC day.
   - The Gate counts them in the filing transaction, under the candidate's row lock (NS-326): the
     "Your profile only" decisions on today's date by `northstar_gate_now()`, not undone, whose
     request's stored facts name the site.
   - The site is the Gate's own stored fact (ADR-0093 item 3), never a caller's.
3. **It counts approvals, not sends.** An approval is counted on the day it was made, whether it
   then sends, waits or is refused. That errs toward fewer sends. The per-ATS gap,
   one-at-a-time-per-ATS and the switches still pace the sends themselves.
4. **Only the built-in rule.** Paul's own approvals and his saved rules are neither counted nor
   limited by it: those sends are his explicit choice.
5. **No schema change.** The site is already stored on the request's facts. The database trigger
   isn't changed. Like the 25, the count is the Gate's under the candidate's lock, not a
   commit-time check.
6. **Status says why.** A profile-only package held by it reads `site_daily_limit`
   (`auto-submit-blocker-read.ts`).
7. **Raising a limit.** A change to `PROFILE_SITE_DAILY_LIMIT` is a code change that names its
   evidence (the site's verified-submit rate, NS-546). Before any site goes above 5, Northstar must
   have an "approaching the limit" alert (NS-551 decision 8). Lowering one needs nothing more.

## Alternatives considered
- **A counter in `claimSubmission` over `apply_submission` rows (the ADR-0091 draft).** Rejected:
  - the Ashby and Lever sends are `ats = 'generic'` rows, so the site would have to be read back
    from the requisition key;
  - it would also count Paul's own approvals;
  - the rule's bound belongs where the rule decides, beside its 25.
- **A limit only on Ashby for the canary.** Rejected: every admitted site needs a bound before it
  is switched on.
- **A Settings control for the limits.** Deferred: a code change keeps every raise reviewed, and
  lowering is rare enough for a code change too.

## Consequences
- + The canary and every later site are bounded per site, below the 25, with no migration.
- + Paul's own sends are unaffected.
- − Counting approvals, not sends, can under-use a day when approvals wait or are refused. That's
  acceptable at canary volume.
- − Changing a limit is a code change.
- We must keep: the site from the Gate's stored facts only; the count under the candidate's lock;
  every limit at or under the 25; the alert before any raise above 5.
