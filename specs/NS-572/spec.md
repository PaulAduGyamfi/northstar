# NS-572: Switch a site off by itself after two unverified sends by the built-in rule

Status: plan approved by Paul as written (2026-12-19, "Approve and build"). Issue: #1450. Parent: #1405 (NS-551, Slice 3).
Requirements: RES-002, RES-008, APPLY-008, OBS-001.
Rules that apply:
- ADR-0007 (fail small);
- ADR-0093 item 5 (accepted): "the later per-site breaker turns it off by itself after 2
  unverified sends in a row";
- ADR-0088 (what proves a send);
- NS-436 (never a network 2xx);
- `.claude/rules/db.md` and `gateways.md`.

No new ADR: this builds what ADR-0093 item 5 already decided.

## Why
Each application is a one-shot submit: a site that stops confirming (a changed page, a new check,
an ATS outage) must stop the built-in rule there before it spends more applications. Paul's
decision 5 (2026-12-19): pause a site after 2 unverified sends in a row. It has to exist before any
site is switched on.

## What changes
1. **What counts (domain).**
   - `PROFILE_SITE_TRIP_AFTER = 2` and `sendVerdict` / `shouldTripSite`, in their own file,
     `packages/domain/src/site-breaker.ts` (built there rather than in `approval.ts`).
   - `sendVerdict` names an attempt that counts: it pressed submit, or may have, and ended
     without proof. Its inputs are the attempt's status, its reason, whether it has a press row and
     its handoff's outcome.
     - **Unverified:** `needs_human` after a press. This covers no receipt (`no_confirmation`), a
       timeout or crash after the press (`driver_error`) and a challenge after the press. An
       `outcome_unknown` counts with or without a press row, because doubt counts, as in
       `countsForPacing`.
     - **Verified:** `submitted`, or a stop whose handoff later closed `mail_confirmed` (ADR-0088's
       `mail` proof) or `submitted` (Paul marked it sent by hand).
     - **Not a send:** a stop before any press (`form_changed`, `unmapped_required`,
       `status_conflict`, a challenge at open) and `in_progress`. These neither count nor reset.
   - A network success is never an input (NS-436).
2. **The check (db).** `checkProfileSiteBreaker(db, candidateId, submissionId)`
   (`packages/db/src/profile-site-breaker.ts`, read-mostly):
   - Read the submission's decision. Only `decided_by = 'policy'` with rule `Your profile only`
     goes on; anything else answers `not_rule`.
   - The site is the decision's request's stored `facts->>'site'` (NS-552), never a caller's.
   - Read that site's rule-approved attempts, newest first, skipping the ones that aren't sends,
     and take the newest `PROFILE_SITE_TRIP_AFTER`.
   - Only attempts started after the site switch's newest "on" count (added after review): turning
     a site back on starts its run over, so the sends that tripped it never trip it again.
   - When all of them are unverified, turn the site's switch off through `setKillSwitch`: actor
     `system`, reason "Paused after 2 unverified sends in a row". It answers `tripped`, or
     `already_off` when it was off. Otherwise it answers `ok`.
3. **Where it runs.** `recordNeedsHuman` (`apply-write.ts`) runs it right after its own
   transaction commits. That covers every ending path: both gateway paths and the stale-claim
   sweep's `outcome_unknown`.
   - It runs after the ending is recorded, never inside it, so a failing check can't block an
     ending (ADR-0007).
   - A throw is caught and put on the span (`northstar.apply.site_breaker`: `failed` and the
     error's class). The next ending checks again.
   - Its answer is on the same span as a code.
4. **What it does.** Turning the switch off stops the site on all three paths:
   - the Gate's new approvals (`site_not_admitted`);
   - approved, unsent sends at the gateway (`HeldBack`, NS-552);
   - Status, which shows the site off.

   The stop that tripped it already has its open `needs_human` handoff, and the flip is a
   `kill_switch.set` feed line by `system`. Paul turns the site back on himself in Status, so
   nothing turns it on again by itself.
5. **Docs.** `.claude/rules/db.md` and `gateways.md` notes; `docs/history/tickets.md`.

## What doesn't change
- No migration and no table: the attempts are read from `apply_submission`,
  `apply_submission_press`, `approval_decision`, `approval_request` and `apply_handoff_done`.
- Paul's own approvals and his saved rules are never read or counted.
- The `ats:*` dependency breakers, pacing, limits and switches are unchanged.
- No new site is switched on.

## Acceptance criteria (each a test that fails without the change)
- [ ] Two rule-approved, pressed attempts on a site that end `no_confirmation` turn the site's
      switch off, by `system`, with one `kill_switch.set` event (a missing receipt).
- [ ] Two that end `outcome_unknown` trip it, including one closed by the stale-claim sweep (an
      ambiguous submission).
- [ ] Two that end `driver_error` after a press trip it (a timeout).
- [ ] A verified send between two unverified ones resets the run, so no trip. So does a stop whose
      handoff later closed `mail_confirmed`.
- [ ] One unverified send doesn't trip it.
- [ ] Stops before a press neither trip nor reset it.
- [ ] Paul's own approvals and his saved rule's never trip it.
- [ ] Another site's attempts never count toward this site.
- [ ] A check that throws never fails the ending: the attempt is still `needs_human` and the
      handoff open.
- [ ] After a trip, the next approved send on that site is held back with nothing claimed: the
      gateway's own `admit()` with `profileRuleSwitches`, on PGlite, after the real stale-claim
      sweep closed the tripping run (`packages/gateways/src/apply/sweep-breaker-db.test.ts`).
- [ ] Turning a site back on starts its run over: a stop before a press, then one unverified send,
      leave it on.
- [ ] Every check passes in each touched package.

## Failure modes
- **The check's read or the switch write fails.** The ending stands, and the span says `failed`.
  The next ending checks again. A missed trip is bounded: the per-site limit (NS-564) caps the
  day at 2 on Ashby.
- **Two endings at once.** `setKillSwitch` takes its advisory lock, and turning off a switch
  that is already off stores nothing.

## Observability
- The span attribute `northstar.apply.site_breaker` takes `not_rule`, `ok`, `tripped`,
  `already_off` or `failed`. It holds codes only, never a site's URL.
- The `kill_switch.set` feed line shows the flip.

## Out of scope
- A rate floor over a window, and the NS-546 telemetry. Two in a row is Paul's threshold.
- Turning a site back on automatically.
- The Ashby canary itself: Paul flips that switch after ADR-0090.
