# NS-552: The "Your profile only" rule sends unattended only on admitted sites, checked again at send

Status: plan approved and ADR-0093 accepted as written (Paul, 2026-12-19). Issue: #1411. Parent: #1405 (NS-551, Slice 1, re-scoped).
Requirements: APPLY-004, APPLY-007, RES-008, OBS-001, OBV-001.
Rules that apply: ADR-0002, ADR-0050, ADR-0078, ADR-0088, and ADR-0093 (Accepted). Also
`.claude/rules/gateways.md`, `.claude/rules/db.md`.

## Why (what the code shows)
NS-551's plan assumed nothing sends unattended until a canary. The code says otherwise:
- **The approval already exists.** The built-in "Your profile only" rule (ADR-0050) is on with no
  switch row. It files a recorded `decided_by='policy'` approval for any profile-only package:
  - `evaluateProfileRule`, `packages/domain/src/approval.ts`;
  - `requestOnce`, `packages/db/src/approval-write.ts`;
  - backed by the `approval_policy_profile_check` trigger, migration 0183.
- **The sites already allow it.** ADR-0078's freeze still lets Ashby and hosted Lever send
  headless (`headlessSendSite`), and Greenhouse's deterministic path never calls the freeze.
  `apps/worker/src/hands-off-e2e.test.ts` sends such a package end to end with no click.
- **Pausing doesn't stop an approved send.** `agent:profile-send` is read only when an approval is
  filed and by the trigger. A paused rule stops new approvals, but an approved package still goes
  out after its undo window.

Paul (2026-12-19) chose to extend this rule rather than add a second policy (ADR-0092 dropped).

## What changes
1. **Which sites can be admitted (code).** `PROFILE_RULE_SITES` in `packages/domain/src/approval.ts`
   is `["greenhouse", "lever", "ashby"]`: the no-gate sites the freeze (ADR-0078) already lets send.
   No other site can be admitted, whatever is switched. `profileSiteOf(ats, applyUrl)` names a
   package's site: the deterministic Greenhouse adapter (`"greenhouse"`), `jobs.ashbyhq.com`
   (`"ashby"`), or a hosted Lever host (`"lever"`, via `hostedAdapter`). Anything else is `null`.
   Greenhouse's on-page marker is still hand-written (#794 item 8), so ADR-0093 says to turn it on
   last, after its marker is re-recorded or its mail receipts prove out.
2. **Which sites are admitted (Paul's switch).** Each admittable site has an opt-in switch,
   `agent:profile-send.<site>` (`profileSiteSwitch(site)`). It counts as **on only when its newest
   `kill_switch` row says enabled**. No row means off, unlike other switches, so nothing is
   admitted until Paul turns a site on. The canary is Paul turning on `agent:profile-send.ashby`.
   The three switches join `OFF_UNTIL_TURNED_ON` (`packages/domain`, the list the one-click
   switch already uses, NS-522), so the existing `isSubsystemOn` reads no row as off for them; no
   new read is needed (changed from the first plan's `isSubsystemOptedIn`). Turning a site off is
   the per-site stop.
3. **The site becomes a fact.** `PackageFacts` gains an optional `site` (one of the three, or
   `null`). `derivePackage` (`package-approval.ts`) and the generic facts
   (`generic-package-approval.ts`) set it from the stored package. Absent (facts filed before this
   slice) reads as not admitted.
4. **The Gate checks it.** `evaluateProfileRule` takes the admitted sites (the caller reads the
   switches) and gains the failed condition `site_not_admitted` when `facts.site` isn't admittable
   or isn't switched on. The package then waits for Paul, as any package the rule declines does
   today.
5. **The database checks it.** Migration 0195 replaces `approval_policy_profile_check`'s function
   (`CREATE OR REPLACE`). It adds: a "Your profile only" decision needs `facts->>'site'` in the
   admittable list (an SQL array) **and** that site's switch row newest-enabled.
   `profile-rule-sql.test.ts` reads 0195 and holds the array equal to `PROFILE_RULE_SITES` and the
   switch prefix equal to the constant, as it already does for the rule and switch names.
6. **The gateway checks again at send** (`submit.ts` and `generic.ts`). For a decision with
   `decidedBy === "policy"` and `ruleName === PROFILE_RULE_NAME`:
   - It recomputes the site from the loaded package (never from the caller). A site not in
     `PROFILE_RULE_SITES` throws `NotApprovedError("PolicyNotAllowed")` before the claim. That is
     the existing refusal: a not-approved ending and one visible dead letter, never redriven.
   - `admit()` also reads `agent:profile-send` (paused: `HeldBack`) and the site's opt-in switch
     (not on: `HeldBack`), with nothing claimed. So pausing the rule or the site stops an
     approved, unsent application. A switch turned back on lets the waiting run go, within the
     run's existing wait limits.
7. **Status says why.** `auto-submit-blocker-read.ts` mirrors `site_not_admitted`, so Status
   doesn't under-report why a profile-only package waits for Paul.
8. **Docs.** ADR-0093 (Proposed), `.claude/rules/gateways.md` and `db.md` notes,
   `docs/history/tickets.md`.

## What doesn't change
- Paul's own saved rules (PolicySet) keep auto-approving exactly as before. They are his explicit
  choice, not the built-in rule.
- The freeze (`headlessSendSite`) and `preparable-boundary.test.ts` stay as they are.
- The undo window, `auto_apply`, `adapter:<ats>` and the breakers stay as they are.
- No marker or receipt check changes. Receipt proof stays NS-549's `verdictFor`.
- Not in this slice (later NS-551 slices): the per-site tiered cap (ADR-0091), the per-site
  breaker after 2 unverified sends in a row (it will turn the site's switch off), and a Settings
  control for the site switches (until then the canary is turned on through the existing switch
  endpoint).

## Behaviour change Paul is choosing
Until Paul turns a site on, **no package is approved by the built-in rule**. Profile-only
packages on Greenhouse, Ashby and Lever wait for Paul's click, as on every other site. A package
the rule approved before this deploys and is still unsent:
- on a company's own career site, ends at send as a visible not-approved letter (`PolicyNotAllowed`),
  for Paul to apply or approve by hand;
- on Greenhouse, Lever or Ashby, is held back at send (`HeldBack`, nothing claimed) while that
  site's switch is off. Its run waits, and either sends with no new click if Paul turns the site on
  within the run's wait limit (`MAX_TOTAL_WAITS`, about three days), or then ends as a visible
  `gave_up` letter.

## Acceptance criteria
- [ ] `evaluateProfileRule` declines with `site_not_admitted` for a site not switched on, for
      `null` and for a missing `site`; it approves an admittable site switched on.
- [ ] A site's switch reads off with no row, on after an enabled row, off after a later disabled
      row (PGlite, `resilience.test.ts`).
- [ ] The trigger refuses an inserted "Your profile only" decision whose site isn't admittable or
      isn't switched on, and accepts one that is (PGlite). `profile-rule-sql.test.ts` holds the SQL
      list and switch prefix equal to the constants.
- [ ] `submit.ts` and `generic.ts` refuse a "Your profile only" decision for a non-admittable site
      with `PolicyNotAllowed`, and hold it back (`HeldBack`, nothing claimed) while
      `agent:profile-send` or the site's switch is off. Paul's own approval and his saved rules
      still send. Tests on fakes cover each path.
- [ ] The hands-off e2e (Greenhouse) keeps every assertion. Its setup turns
      `agent:profile-send.greenhouse` on, as Paul would.
- [ ] Every check passes in each touched package (domain, db, gateways, worker, api and web if
      touched).

## Failure modes
- A wrong or missing site fact is "not admitted": the package waits for Paul. It fails closed.
- A throwing switch read in `admit()` is already `HeldBack` (`guard_error`). It fails closed.
- Refusing at send after an approval is a visible letter, never a silent drop or a retry.

## Observability
- The span keeps `northstar.apply.ats` and the outcome.
- A refusal is the existing not-approved ending and letter. A hold is the existing `HeldBack`
  with `by` naming the switch.
- Codes only: no host or URL on a span.

## Out of scope
- The cap and the breaker (later slices).
- Admitting any site (the canary slice, Paul's go-ahead).
- Changing the freeze.
