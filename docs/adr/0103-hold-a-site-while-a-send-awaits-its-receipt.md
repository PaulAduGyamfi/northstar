# ADR-0103 — Hold a job site while an unproven send waits for its confirmation email

**Status:** Proposed (drafted by an agent under NS-606; only Paul accepts it) · **Date:** 2026-12-27 ·
**Amends:** ADR-0097 item 1, ADR-0093 item 5 · **Uses:** ADR-0007, ADR-0088, ADR-0102 (Proposed)

## Context
ADR-0097 switches a job site off after one unverified send by the built-in "Your profile only"
rule. The check runs right after the send's ending is recorded, but the inbox is read every 15
minutes. A confirmation email is accepted proof (ADR-0088), yet it can't arrive in time to count.
One slow page therefore stops hands-off sending on that site until Paul acts, even when the
application went through.

## Decision
1. **An unproven send holds its site.** While a site's newest rule-approved send since Paul's last
   "on" is unverified, no further rule-approved send on that site is claimed. The hold is read from
   stored records each time. It is not a switch and is never stored.
2. **The claim enforces it**, after the check for a send in progress and under the same lock, so
   two sends can't pass each other. A held send claims nothing and tries again later. A rule
   decision that names no valid site is refused.
3. **Proof ends the hold:** a visible confirmation, a qualifying receipt email, or Paul marking the
   application submitted. A network success is never proof. Nothing is sent again.
4. **The switch goes off when proof can no longer be expected:**
   - at once, or on the next sweep, when no receipt could clear the send, including an application
     with no mail tag;
   - otherwise after ADR-0102's window from the last press, once an inbox pass has run after that
     window, and no later than 24 hours after the press;
   - with no wait for an inbox pass when inbox reading is off, or when the window is 0.
5. **The hold outlasts the window.** It stays until the switch goes off, so a late or stopped
   background pass never reopens the site.
6. **Unchanged.** The threshold is one. Only Paul turns a site back on. A receipt after the switch
   goes off corrects the application, not the switch. Paul's own approvals and saved rules are
   neither counted nor held.

## Alternatives considered
- **Switch the site off, then let the email switch it back on.** It breaks "only Paul turns a site
  back on" and mixes Northstar's pauses with his.
- **Hold only while the window runs.** The site would reopen between the window's end and the next
  background pass.
- **Check before the claim, with the switches.** Another send could end between the check and the
  claim, and a repeated call for the unproven send would be held instead of getting its answer.
- **A stored hold record.** It needs a migration, and a stopped worker could leave one behind.
- **Go back to two unverified sends.** A second application would go out while the first is in doubt.

## Consequences
- + One slow page no longer ends hands-off sending on a site when the email arrives.
- − A site with a real problem is switched off about 2 hours later, or up to 24 hours when no inbox
  pass runs. No rule-approved send leaves on it meanwhile.
- − Applications approved during a hold stay approved. After a switch-off they can go out when Paul
  turns the site back on, within the run's limit of about 3 days.
- We must keep the hold and the breaker on the same reading of a site's sends, and the sweep must
  keep running the timed check.
