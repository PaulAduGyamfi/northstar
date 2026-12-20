# ADR-0097 — The per-site breaker trips after one unverified send for the canary

**Status:** Accepted (Paul, 2026-12-20, in the NS-587 session: "Yes") · **Date:** 2026-12-20 · **Amends:** ADR-0093 item 5

## Context
ADR-0093 item 5 says the per-site breaker turns a site's `agent:profile-send.<site>` switch off by
itself "after 2 unverified sends in a row". NS-572 built it with `PROFILE_SITE_TRIP_AFTER = 2`
(Paul's decision 5, 2026-12-19).

The Ashby canary is the first time the built-in "Your profile only" rule sends without Paul on a
site. Its receipt pipeline (NS-549 `verdictFor`, ADR-0088) isn't proven there yet.

The risk is a wasted application. An unverified send may have gone wrong, and that costs a real
application, which can't be undone: a second send to the same job is a duplicate, and a broken one
leaves a poor first impression. At the canary's daily limit of 2 (ADR-0095), pausing after one
send costs at most one send that day.

Paul approved the change in the session on 2026-12-20. Asked "Should I set the pause threshold to
1 and update its tests to match?", he answered "I approve whatever makes my application #1"
(NS-587, #1501).

The change serves the fail-small requirements (RES-*, ADR-0007) and the auto-submit safety rules
in docs/requirements/03-auto-apply.md.

## Decision
1. **The threshold is one.** `PROFILE_SITE_TRIP_AFTER` in `packages/domain/src/site-breaker.ts`
   is 1. One unverified send by the built-in rule on a site turns that site's switch off as
   `system`. ADR-0093 item 5's "2 unverified sends in a row" reads "1 unverified send" while this
   record stands.
2. **Everything else in item 5 and NS-572 is unchanged.** `sendVerdict` and `shouldTripSite` read
   the constant, so these rules stay as they were:
   - a stop before any press is skipped;
   - `submitted`, or a handoff closed `mail_confirmed` or `submitted`, is verified and never trips;
   - only the rule's own decisions count, so Paul's approvals and his saved rules' are left out;
   - each site counts only its own sends;
   - only Paul turns a site back on, and attempts before his newest "on" don't count.
3. **The pause line follows the constant.** `siteTripReason()` writes "Paused after 1 unverified
   send". At 2 it would write "Paused after 2 unverified sends in a row".
4. **Going back to 2 is a later decision.** It needs a record that amends this one. The change
   itself is the constant plus the tests that expect a trip after one.

## Alternatives considered
- **Keep 2 (ADR-0093 as written).** It lets a second application go out on a site whose first
  send already went unconfirmed. During the canary that is the outcome Paul wants to avoid.
- **A per-site threshold setting.** It adds a setting, a migration and a UI for one site in a
  canary. A named constant is enough until steady state shows a need.
- **Pause the whole rule (`agent:profile-send`) on one unverified send.** That stops Greenhouse and
  Lever for an Ashby problem. Failing small (ADR-0007) keeps the stop to the site that misbehaved.

## Consequences
- The first send that goes wrong on a site stops that site. No second application goes out there
  until Paul looks and turns it back on.
- Paul turns a site back on more often. A single stop for a reason that wasn't the site's fault
  (one slow page) now pauses the site where two were needed before.
- Steady state may want 2 again once a site's verified-send rate is known. That needs a new record
  and the test changes listed above.
- ADR-0093 stays accepted. This record amends only item 5's number.
