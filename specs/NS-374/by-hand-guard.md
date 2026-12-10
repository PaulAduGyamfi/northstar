# NS-374 (#794): a rule never sends an application Paul may have applied to himself

Parent: #794 (the robustness pass of 2026-12-10). Follows `question-exit.md` (#921) and
`choice-exit.md` (#922), which offer "apply on the job site yourself" and noted this gap.

## Problem

An application whose package stopped on `apply_by_hand` or a question Northstar can't fix
(`NO_FIX_QUESTION_REASONS`) offers Paul the job site and "I applied". If he applies there and doesn't
press it, a later change (a new form, a saved answer that matches a choice) can let the daily rerun
file a new round. A saved "Send applications for me" rule could then approve it and the Apply
Gateway would send the application a second time (RES-006: never double-submit).

## Change

1. **The Gate's own guard**, like `applicationDeclinedBefore`: inside the filing transaction,
   `applicationOfferedByHand` (`packages/db`, `by-hand-offered-read.ts`, read-only) asks whether the
   application's own `package.needs_human` events ever carried one of those codes
   (`BY_HAND_OFFER_CODES`). If so, no rule approves the round: the outcome is
   `{ auto: false, why: "offered_by_hand" }` and it waits for Paul. No table, no migration.
2. **To approve warns.** `packagesOfferedByHand` names such waiting packages; `GET /approvals` marks
   them `byHandOffered: true` (sent only when true), and the card says "You may have applied to
   this job yourself. Check before you approve it, so it isn't sent twice." (`MAY_HAVE_APPLIED`).
3. **Only on its own card.** A batch never approves one (`approve_alone_by_hand`, and "Decide
   several at once" leaves it out), and the notification's Approve page sends Paul to To approve
   (`approve_in_queue`), since it doesn't show the warning.

Paul's own approval on the card still sends it: he is the one who knows whether he applied.

## Tests

- db: a round after a `not_a_choice` stop waits (`offered_by_hand`); so does one after an older
  `apply_by_hand` stop with newer stops since; a `not_matched` stop doesn't block the rule; the
  reader names the right request and no other.
- api: the card field, the batch refusal, a lone approve, a failed read failing the queue, and the
  Approve page's `approve_in_queue`.
- web: the field reads, the batch list leaves it out, the batch sentence, the warning's words.
