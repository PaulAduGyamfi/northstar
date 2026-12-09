# NS-352: Auto-approve rules for prep plans, banked answer drafts and follow-up nudges

Status: in progress (slice 1: ADR, rules and the Gate)
Requirements: APR-001, APPLY-004, ANS-005, RPL-002, RPL-004, CAL-003
Rules that apply: ADR-0002, ADR-0017, ADR-0043 (this ticket), `.claude/rules/db.md` (the Gate)

## Why
Paul (2026-12-09) allowed his auto-approve rules to cover interview prep plans, banked answer drafts
and follow-up nudges, all off by default. Only application packages can be auto-approved today.

## Behavior (slice 1)
- `PolicyRule` gains three kinds: `prep_plan`, `answer` and `follow_up_nudge`, each with a name and
  an optional `maxPerDay`.
- The Gate decides eligibility from storage, in the filing transaction (ADR-0043 item 2):
  - a prep plan filed by `requestPrepPlanApproval`;
  - a model-drafted answer citing at least one approved story, only atoms of the current import,
    no follow-ups, never one Paul typed;
  - a reply whose body is exactly a nudge, with no cites and the company's own domain vouching
    for its message.
- `maxPerDay` counts today's policy approvals of the rule's kind.
- A migration lets the decision trigger accept policy decisions on those three kinds.
- Undo window, `declined_before` and `verifyApproval` are unchanged.
- Slice 2: the settings page and API switches, keeping the policy set whole.

## Acceptance criteria
- [ ] Each kind is approved by its rule when eligible and waits when not, or with no rule.
- [ ] A typed answer, a non-nudge reply and a nudge whose message the company didn't vouch for
      never auto-approve.
- [ ] `maxPerDay` counts per kind.
- [ ] The trigger refuses a policy decision on `outreach`, `profile_fix`, `growth_plan` and a
      `user`-filed answer.
- [ ] An existing package rule set parses and behaves as before.

## Failure modes
Eligibility read fails → the transaction fails, nothing filed (the producer's retry rules apply).
A rule set that no longer parses counts as no rules (ADR-0017 item 7).

## Observability
The existing `approval.requested` and `approval.decided` events and the `approval.request` span.
No new event types.

## Out of scope
Rule conditions beyond `maxPerDay`; any other kind (ADR-0043 item 5).
