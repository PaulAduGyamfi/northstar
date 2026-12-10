# NS-407: send applications built only from Paul's own details without asking

Issue #970 (agent-filed). Parent: #794. Decision record: ADR-0050 (Proposed).

## Why
Paul, 2026-12-10: "When there's drafted answers, that's when it would need my approval, which
should just be one click. It should just be a review and one click. Nothing overcomplicated and
nothing adding more work to my end. Other than that, when it's using generic information that's
already been provided in my user profile or from my resume, it should just automatically apply
without me having to intervene."

## Rules that apply
- ADR-0002 (the Gate), ADR-0017, ADR-0034, ADR-0043, ADR-0046, ADR-0050.
- APPLY-003, APPLY-004, APPLY-007, RES-006.

## What changes (slice 1)
- **Domain** (`approval.ts`):
  - `PackageFacts.profileOnly` (optional; absent reads as false).
  - The built-in rule `PROFILE_RULE_NAME`, with `PROFILE_RULE_MAX_PER_DAY` (25).
  - `PROFILE_SEND_SWITCH` (`agent:profile-send`).
  - `evaluateProfileRule`: auto only when `profileOnly`, no new account, under the daily limit.
- **Gate** (`packages/db`):
  - `derivePackage` (Greenhouse) sets `profileOnly` when every filled field is a verified bank
    claim of an answer Paul approved himself, or his own answer for this application. A cover
    letter must be his own, never a drafted one. Factual settings in Greenhouse forms need the
    producer to name them: slice 2.
  - `deriveGenericPackage` (career sites, Ashby, Oracle) sets it when every value resolved from
    storage is a contact detail, setting, address part, his own approved answer, the resume or his
    own cover letter. None may be rule-banked, no later-page value may need his tick, and there may
    be no account and no Oracle part.
  - `requestOnce` tries "Your profile only" after Paul's own rules, while the switch isn't paused.
    The decision has no policy set and that rule name. `declined_before`, `offered_by_hand` and
    `reworded_resume` still hold.
- **Database** (migration 0154):
  - `approval_decision`'s CHECK allows a policy decision with no set only under that rule name.
  - The deferred `approval_policy_profile_check` re-checks the stored facts and the switch.
- **Feed**: the decision's line reads "Approved automatically: every answer came from your profile".
- **Status**: the switch is offered from the start, worded.

## Later slices
- Greenhouse factual settings, named by the producer and checked by the Gate.
- The switch in Settings → "Send applications for me".
- "Show the answer first" counting the card itself as shown.

## Acceptance
1. A generic package whose values are all Paul's stored details is approved by policy with that
   rule. One with a drafted letter, a rule-banked answer, a ticked later value, an account or an
   Oracle part waits.
2. A Greenhouse package of verified, Paul-banked answers is approved; one with any other field
   waits.
3. Pausing the switch keeps every package waiting.
4. The database refuses a forged profile-rule decision on facts without `profileOnly`, or while
   the switch is paused.
5. `declined_before`, `offered_by_hand` and `reworded_resume` still keep a package waiting.
