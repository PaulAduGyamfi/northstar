# NS-352: Auto-approve rules for prep plans, banked answer drafts and follow-up nudges

Status: in progress (slice 1 merged: ADR, rules and the Gate; slice 2: settings switches)
Requirements: APR-001, APPLY-004, ANS-005, RPL-002, RPL-004, CAL-003
Rules that apply: ADR-0002, ADR-0017, ADR-0043 (this ticket), `.claude/rules/db.md` (the Gate)

## Why
Paul (2026-12-09) allowed his auto-approve rules to cover interview prep plans, banked answer drafts
and follow-up nudges, all off by default. Only application packages can be auto-approved today.

## Behavior (slice 1)
- `PolicyRule` gains two kinds: `prep_plan` and `follow_up_nudge`, each with a name and an optional
  `maxPerDay`. Answers wait for a later slice (ADR-0043 item 7): banking one needs Paul's own
  approval until the Gate re-checks its quotes.
- The Gate decides eligibility from storage, in the filing transaction (ADR-0043 item 2):
  - a prep plan filed by `requestPrepPlanApproval`;
  - a reply whose body is exactly a nudge, with no cites, sent to one of the company's own domains,
    and the company's own domain vouching for its message.
- `maxPerDay` counts today's policy approvals of the rule's kind.
- A migration lets the decision trigger accept policy decisions on those two kinds, and refuses at
  commit a policy-approved reply that isn't such a nudge.
- Undo window, `declined_before` and `verifyApproval` are unchanged.
- Slice 2: the settings page and API switches, keeping the policy set whole.
  `GET`/`POST /settings/send-for-me/kinds` turn one kind's rule on (with an optional daily limit,
  under a fixed name per kind) or off, and keep the application rule and the other kind's rule.
  The existing `GET /settings/send-for-me` answer is unchanged. No migration.

## Acceptance criteria
- [ ] Each kind is approved by its rule when eligible and waits when not, or with no rule.
- [ ] A non-nudge reply, a nudge to another domain and a nudge whose message the company didn't vouch
      for never auto-approve; no answer ever does.
- [ ] `maxPerDay` counts per kind.
- [ ] The trigger refuses a policy decision on `outreach`, `profile_fix`, `growth_plan` and any
      answer.
- [ ] An existing package rule set parses and behaves as before.

## Acceptance criteria (slice 2)
- [x] Turning one kind on or off keeps the application rule and the other kind's rule.
- [x] A daily limit out of bounds is refused by its field name, and nothing is stored.
- [x] Both routes need Paul's session; `GET /settings/send-for-me` answers as before.
- [x] The page says a rule only says yes; Paul still runs the step that writes to his calendar or
      Gmail, and still sends each follow-up.

## Failure modes
Eligibility read fails → the transaction fails, nothing filed (the producer's retry rules apply).
A rule set that no longer parses counts as no rules (ADR-0017 item 7).

## Observability
The existing `approval.requested` and `approval.decided` events and the `approval.request` span.
No new event types.

## Out of scope
Rule conditions beyond `maxPerDay`; answers (ADR-0043 item 7); any other kind (item 5).
