# NS-606: Hold a job site while an unproven send waits for its confirmation email

Status: draft, waiting for Paul's approval
Requirements: APPLY-007, APPLY-008, APPLY-009, RES-002, RES-006, RES-008, OBS-001
Rules that apply: ADR-0007, ADR-0088, ADR-0093, ADR-0097, ADR-0102 (Proposed), ADR-0103 (Proposed,
this ticket), `.claude/rules/db.md`, `gateways.md`, `worker.md`

## Why
When Northstar presses Submit and sees no confirmation, it switches that job site off at once
(`packages/db/src/apply-write.ts:583`). The inbox is read every 15 minutes, so the email that
proves the send always arrives too late, and it never turns the site back on. One slow page ends
hands-off sending until Paul steps in.

## Behavior
**Hold.** A site is held while its newest send by the "Your profile only" rule, since Paul last
turned the site on, is unproven. The next rule-approved send there is refused before anything is
claimed and tries again within 15 minutes. Applications are still prepared and approved. No switch
changes, and nothing is sent twice.

**Release.** The hold ends by itself when the confirmation email proves the send, or when Paul
marks the application submitted.

**Switch off.** The site's switch goes off, as today, when:
- **No email could clear the send:** at once, or on the next 5-minute sweep. That covers no mail
  tag on the application, no open card, no recorded press, a reason an email can't clear, or a card
  Paul closed as not sent.
- **The wait ended without proof:** after `WORKER_RECEIPT_CONFIRM_MINUTES` (2 hours) from the last
  press, once an inbox pass has run after that point, and never later than 24 hours after the
  press. With inbox reading off, it doesn't wait for a pass.

The hold lasts until the switch goes off, so a stopped background job never reopens the site. Only
Paul turns a site back on.

| Ending | Result |
|---|---|
| No confirmation, or a browser error, after the press | Hold |
| Bot check or emailed code after the press, card open | Hold |
| Greenhouse bot check after the press (opens no card) | Off at once |
| Run died after the press | Hold, once the sweep closes it |
| Unknown ending with no press recorded | Off at once, as today |
| Any of these with plain email on (no mail tag) | Off at once |
| Any stop before a press | Neither |

**What Paul sees.** A waiting application says it waits for a confirmation email. Status shows a
site Northstar paused as paused, with the reason, instead of healthy. "Send applications for me"
shows each site's real state. One bad send gives one notification.

## Acceptance criteria
- [ ] In the real order (stop, hold, email), the switch never changes and the next send goes out.
- [ ] While held, a rule-approved send on that site claims nothing. Another site, and Paul's own
      approvals, still send.
- [ ] A rule decision with no valid site is refused, never treated as free to send.
- [ ] Repeating the unproven send's own call returns its recorded ending, not a hold.
- [ ] With the wait over and the sweep not yet run, the site is still held.
- [ ] After the wait and an inbox pass, one sweep switches the site off once, as `system`.
- [ ] With no inbox pass since the wait ended, the site stays held until 24 hours after the press.
- [ ] A send with no mail tag switches the site off at once.
- [ ] Turning a site off and on by hand clears the hold.
- [ ] A site Northstar paused no longer reads "Off until you turn it on".
- [ ] One bad send, from press to switch-off, sends one push.
- [ ] Every existing breaker assertion passes unchanged.

## Failure modes
- **Worker stopped:** nothing sends. The hold is read from stored rows, so a restart neither loses
  it nor leaves it stuck.
- **Sweep failing:** the site stays held and the sweep's existing dead letter tells Paul.
- **Gmail failing:** the site may go off although the email would have proved the send. That is the
  safe direction. A late email still corrects the application.
- **Database error in the hold check:** the claim fails and nothing is sent.

## Observability
The submission span's `northstar.apply.held_by` gains `receipt`, and the breaker's answer gains
`held`. The switch-off keeps its `kill_switch.set` event and feed line. No new event, and nothing
personal.

## Plan
No migration, dependency, new setting or workflow change. Four PRs, about 150 to 250 lines each
with tests. Each gets the reviewer and the security-reviewer.
1. **The check in the claim.** `claimSubmission` asks, right after its in-progress check and under
   the same lock, whether the decision's site has an unproven rule-approved send. If so it answers
   `AwaitingReceipt`, which both gateways map to `HeldBack` with no retry time. Sites still switch
   off at once, so nothing changes yet.
2. **What Paul sees.** Blocker words, the Status line for a site Northstar paused, and a push only
   when the send opened no card of its own.
3. **The delayed switch-off** (merges only after Paul accepts ADR-0103). A pure `siteState` in
   `packages/domain/src/site-breaker.ts` answers clear, held or trip. The ending check trips only
   when no email could help. The 5-minute stale-claim sweep does the timed trip. The rule and the
   sweep land together, or a held site would never switch off. Includes one browser test: first
   send unproven, email arrives, second send goes out with no click.
4. **Settings wording.** Each site's state on "Send applications for me", and the guide's outdated
   "25 a day" text.

## Out of scope
- The threshold of 1, and whether a bot check should count against a site.
- Ashby's short wait on the page, and the wording the receipt check accepts. Both are later fixes.
- Applications filed while a site was off, and Paul's own saved rules.

## Decisions for Paul
1. **Accept ADR-0103:** the site waits for the email before it is switched off. Recommended: yes.
2. **Accept ADR-0102 with it**, so the same 2 hours covers this wait and the "check this
   application" push. Recommended: yes.

Defaults chosen, which Paul can change: a wait shows on the application and in settings but doesn't
turn the Status dot amber. "It didn't go through" and "I gave up" switch the site off. "I submitted
it" lets the site carry on, as ADR-0097 item 2 already counts it as proved.

## Open questions
- The timings are worked out from the code, not measured: a 2-hour hold uses about 11 of a run's
  300 waits, and 24 hours about 99.
