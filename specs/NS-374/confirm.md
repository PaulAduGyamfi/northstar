# NS-374 item 10, slice 1: give `confirmQuestion` a caller

Parent: #794 item 10 (ANS-002, APPLY-001). No migration.

## Problem
`confirmQuestion` (NS-137, NS-233) has no caller. A required form question the lexical matcher
left as new (it scored low, or two catalog questions tied) stops the package as `not_matched`,
even when Paul has banked an answer to the catalog question it really asks.

## What this slice does
- `preparePackage` (`packages/pipeline`) takes an optional `confirm` port. Before assembly it asks
  it only for a **required** question that:
  - code's own `matchQuestion` left new as `below_threshold` or `ambiguous`;
  - isn't negated or disguised;
  - has a banked answer for at least one question `confirmCandidates` offers for its label (a pick
    with no banked answer would still stop the package, so the call would buy nothing).
- At most `MAX_CONFIRMS_PER_PREPARE` (3) calls a package. The map is built once and used by both
  builds of the round, so the draft and the filed package agree.
- A call that throws (held back, transport) keeps code's match: the package stops for Paul as
  before. Never a failed step.
- `assemblePackage`'s own rules are unchanged: a pick counts only where code left the label new
  and it is one of `confirmCandidates(label)`, and a model's pick always counts as `new` for the
  Gate, so no policy approves it and Paul sees it in To approve.
- The worker binds the port (`pipelinePorts`) only with a Claude key: `confirmQuestion` through
  the drafting gateway behind `agent:question-confirm`, the `anthropic` breaker and the spend cap.

## After review
- No call unless the picks could let the package go to Paul: no other reason stops it and every
  unanswered question is `not_matched` and worth confirming (`picksFor`).
- At most `MAX_CONFIRM_CALLS_PER_DAY` (30) a UTC day, by the route's `llm_spend` rows; one
  `pipeline.confirm` span a call with its outcome only (`picked`, `none`, `daily_limit`, or the
  error's class).
- A crash resume at `package_ready` asks again. A different answer changes the draft's hash and the
  round stops as `inputs_changed`, visibly, never filing twice. Kept over skipping the call on
  resume, which would make every resumed round that used a pick stop the same way.

## Not in this slice
Slice 2: drafting a required unmatched free-text question as a company-specific answer, under the
Gate and never banked as reusable.

## Tests
- A required low-scoring question with a banked answer is confirmed, filled, and counts `new`.
- No banked answer for any candidate: no call.
- Optional, matched, negated questions: no call.
- A throwing confirm keeps the stop (`not_matched`), and the step doesn't fail.
- At most 3 calls a package.
