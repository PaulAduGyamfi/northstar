# NS-194: the account steps' verification wait asks the model for an ambiguous email

Status: in progress (autonomous lane, ADR-0016)
Issue: #164 (step 2; step 1, real recordings and a 5/5 baseline, landed in NS-266). Parent: #90
Requirements: VER-003 (assisted extraction), VER-005 (codes and links never kept)
Rules that apply: ADR-0016, ADR-0021 (spend cap), ADR-0040 item 6, `.claude/rules/worker.md`

## Paul's decision
Step 2 asked whether the verification wait calls `offerAssisted` with `modelPick({ enabled: true })`.
The orchestrator assigned it "on by default and with no migration", relaying Paul's standing
words on 2026-12-10: "I approve all bash commands and anything that needs approval". That is a
blanket line relayed by an agent, not Paul's own answer to this question, so the orchestrator
asked him that question on 2026-12-10: "Should it send that email's text and codes to Claude
(Anthropic) to pick the right one? It would be on by default and pausable on Status, and the code
is never logged or stored." He chose "Yes, on by default" (relayed by the orchestrator, posted on
#164). Two things make it easy to
undo: `agent:verification-extract` is always offered under Status → Pause or resume (added to the
web app's fixed switches), and without a Claude key nothing is sent.

What it changes: an ambiguous sign-up email's body (up to 8,000 characters) and its candidate codes
or links now go to Anthropic, the same as the other model routes' untrusted text. Nothing about them
is kept on our side (VER-005).

## Why
The account steps' wait (`createVerificationPort`, NS-322 slice 5b) never passes a pick, so an email
holding two codes or two links always goes to Paul (`ambiguous_content`), even when it obviously
says which one to use.

## Behavior
- `createVerificationPort`'s `pick` becomes per candidate (`(candidateId) => CandidatePick`), and
  the wait passes the candidate's pick to `pollWindow`, so an ambiguous email goes through
  `offerAssisted`.
- The worker binds it with `verificationPickPort` (`wiring.ts`): `modelPick({ gateway, enabled:
  true })` over one Claude gateway per candidate. That gateway sits behind the stored
  `agent:verification-extract` switch, the `anthropic` breaker and the shared spend cap (the
  route's priority is `fresh`). It is bound only when the worker has a Claude key
  (`config.draftingLlm`); without one the wait behaves as before.
- Nothing about the catcher changes. The model answers an index only, never a code or link. A
  chosen link still passes `checkLink`. A refusal, a cut-off or invalid answer, a held-back call
  (switch off, breaker open, cap reached) or a transport error is the same `ambiguous_content`
  handoff as before. No code or link is logged, stored, put in a span or sent to Temporal.
- On by default: no feature setting (that needs a migration). Paul turns it off with the
  `agent:verification-extract` switch on Status.

## Acceptance criteria
- [x] The wait passes the candidate's own pick to the catcher's assisted offer, and an ambiguous
      email the pick settles is `verified` (test).
- [x] Without a pick an ambiguous email is still a handoff (test).
- [x] `verificationPickPort` gives a pick that calls the `verification-extract` route through a
      guarded gateway, and the switch off makes it a handoff with no model call (test on a fake
      client).
