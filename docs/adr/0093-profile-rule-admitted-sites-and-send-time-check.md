# ADR-0093 — The "Your profile only" rule sends unattended only on sites Paul admits, checked again at send

**Status:** Accepted as written (Paul, 2026-12-19, "Accept and build") · **Date:** 2026-12-19 · **Amends:** ADR-0050 · **Uses:** ADR-0002,
ADR-0078, ADR-0088 · **Replaces the draft:** ADR-0092 (NS-551 plan branch, dropped by Paul's
choice, 2026-12-19). Paul accepts this record; an agent can't (ADR-0016 item 6).

## Context
NS-551 (#1405) wants Northstar to apply to newly posted jobs with no click from Paul, proved by a
receipt, one site at a time behind a canary. Its plan drafted ADR-0092, a second recorded
auto-approval policy. The code shows that policy already exists and already acts:

- **The approval.** ADR-0050's built-in "Your profile only" rule files a recorded
  `decided_by='policy'` approval for any profile-only package:
  - `evaluateProfileRule`, `packages/domain/src/approval.ts`;
  - `requestOnce`, `packages/db/src/approval-write.ts`;
  - the `approval_policy_profile_check` trigger, migration 0183.

  Its switch `agent:profile-send` is on with no row.
- **The sites.** ADR-0078's freeze lets Ashby and hosted Lever send headless (`headlessSendSite`),
  and Greenhouse's deterministic path never asks the freeze.
- **The proof.** `apps/worker/src/hands-off-e2e.test.ts` files, approves and sends such a package
  with no click.

So unattended sending on all three no-gate sites is possible today, with no canary, no per-site
stop, and a switch that pauses new approvals but not an approved, unsent one (the gateways never
read `agent:profile-send`). Paul chose to harden this rule rather than add a second policy.

## Decision
1. **One rule.** The built-in "Your profile only" rule stays the only built-in auto-approval for
   application packages. No second policy is added. Its existing conditions (profile-only, no new
   account, the daily limit, the honesty floors in `requestOnce`, the trigger's checks) all stay.
2. **It approves only on a site Paul admits. Admission has two parts:**
   - **Code: which sites can ever be admitted.** `PROFILE_RULE_SITES = ["greenhouse", "lever",
     "ashby"]`, the no-gate sites the freeze already lets send. A package's site comes only from
     `profileSiteOf` over the stored package. Any other site is never admitted.
   - **Paul: which are admitted now.** One opt-in switch per site, `agent:profile-send.<site>`.
     Unlike every other switch, **no row means off**: a site is admitted only while its newest row
     says on.
3. **The site is a stored fact.** `PackageFacts.site` is set by the producers. Missing or `null`
   is not admitted.
4. **Checked three times, by plain code:**
   - **The Gate when filing.** `site_not_admitted` is a failed condition.
   - **The database at commit.** Migration 0195 extends the trigger: the site in the list, and its
     switch's newest row on. `profile-rule-sql.test.ts` holds the SQL list equal to the constant.
   - **The Apply Gateway at send, before the claim.** It recomputes the site from the loaded
     package. A site off the list is `PolicyNotAllowed`. `agent:profile-send` paused, or the site's
     switch off, is `HeldBack` with nothing claimed. So pausing the rule or a site stops approved
     sends that haven't gone out, not only new approvals.
5. **The canary is a switch.** Admitting Ashby for NS-551's canary means Paul turns on
   `agent:profile-send.ashby`. Turning it off is the per-site stop; the later per-site breaker
   turns it off by itself after 2 unverified sends in a row. The per-site cap is ADR-0091's.
6. **Greenhouse last.** Greenhouse's on-page marker is still hand-written (#794 item 8). Turn its
   switch on only after the marker is re-recorded or its sends prove out by mail receipt (ADR-0088).
7. **Proof is unchanged.** "Submitted" stays NS-549's `verdictFor`: a visible confirmation or a
   receipt email, never a network success.
8. **Paul's own saved rules are unchanged.** They are his explicit choice and keep their own
   conditions.

## Alternatives considered
- **A second "Autonomous send" policy (the ADR-0092 draft).** Rejected: it duplicates the built-in
  rule, and the built-in rule would still approve the same packages unless it was narrowed anyway.
- **A code-only admitted list.** Rejected: admitting the canary would take a migration and a
  release, and the e2e tests would need a test-only override of the database trigger.
- **Make the site switches normal (no row = on).** Rejected: every site would be admitted the
  moment this shipped, the opposite of a canary.
- **Admit only Ashby and Lever in code (strict recorded receipts).** Rejected for now: Greenhouse
  already sends unattended today and the hands-off e2e runs on it. Item 6 keeps it switched off
  until its marker is recorded.

## Consequences
- + Nothing is sent by the built-in rule until Paul turns a site on: today's unattended sending
  stops when this ships, and comes back one site at a time.
- + Pausing the rule or a site stops approved, unsent applications too.
- − Profile-only packages wait for Paul's click until a site is on. A package the rule approved
  before this ships, still unsent, ends at send as a visible not-approved letter.
- − A new switch kind (opt-in, no row = off) beside the usual one. Status and any future Settings
  control must show it as off when no row exists.
- We must keep: `PROFILE_RULE_SITES` equal to the trigger's list; the site derived only from the
  stored package; the send-time check before the claim; no row = off for the site switches.
