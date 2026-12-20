# NS-587: Trip the per-site send breaker after the first unverified send (canary hardening)

Status: approved by Paul (2026-12-20, in the session: the threshold of 1 and the test updates)
Requirements: APPLY-* auto-submit safety, RES-* fail small; builds ADR-0093 item 5 (NS-572)
Rules that apply: ADR-0093, ADR-0097 (Accepted 2026-12-20: amends ADR-0093 item 5's threshold), ADR-0007, `.claude/rules/db.md` (NS-572 note),
`.claude/rules/gateways.md` (NS-572 note), `.claude/rules/tests.md`

## Why
The receipt pipeline isn't proven yet. During the Ashby canary, a send that goes wrong uses up a
real application, which can't be undone. One unverified send is enough reason to stop and look.
At 2 sends a day, pausing one send early costs almost nothing. Paul approved the threshold of 1
and the test updates in the session.

## Behavior
- `PROFILE_SITE_TRIP_AFTER` (`packages/domain/src/site-breaker.ts`) becomes **1**. A comment says
  it is the canary's value and that steady state may set it back to 2. `shouldTripSite` keeps
  reading the constant, so moving it back changes no logic, only the tests that expect one.
- After one unverified send, a site's `agent:profile-send.<site>` switch turns off as `system`.
  These count as unverified:
  - a pressed `no_confirmation`;
  - an `outcome_unknown`, with or without a press;
  - a `driver_error` after a press.
- Unchanged:
  - A stop before any press is still skipped.
  - A verified send (`submitted`, or a handoff closed `mail_confirmed` or `submitted`) still never
    trips, and resets the run.
  - Paul's own approvals and his saved rule's are still not counted.
  - Each site counts only its own sends.
  - Turning a site back on still starts the run over.
  - It still turns a site off only as `system`.
- The pause line reads "Paused after 1 unverified send". Today it reads "Paused after 2
  unverified sends in a row"; the wording is built from the constant.

## Acceptance criteria
- [x] Domain: one unverified send trips. A newest send that was verified doesn't. A stop before a
      press neither counts nor resets.
- [x] DB: each of the three cases trips after ONE unverified send, with the `system` row and its
      reason. A confirmed send, or one a receipt email proved, doesn't trip. Re-enabling starts
      over: a send before Paul's "on" doesn't count. A newer confirmed send on another site, or one
      Paul approved himself, never hides this site's unverified send.
- [x] Gateways: the stale sweep's one ambiguous close switches the site off, and the gateway then
      holds the next send back.
- [x] `/verify` is green in domain, db and gateways.

## Failure modes
Unchanged from NS-572: a failing check never blocks an ending, and its class goes on the span.

## Observability
Unchanged: the `kill_switch.set` event by `system`, and `northstar.apply.site_breaker` on the
span.

## Out of scope
Making the threshold a setting per site or in the UI. It stays one named constant.

## Open questions
None.
