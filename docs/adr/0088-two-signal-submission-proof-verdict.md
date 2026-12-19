# ADR-0088 — One two-signal submission-proof verdict; the network is a span signal only

**Status:** Accepted as written (Paul, 2026-12-19: "Yes" to the NS-549 plan and this record; all three open questions settled as proposed) · **Date:** 2026-12-19 ·
**Builds on:** ADR-0059 (Accepted, unchanged: "Network success alone is never proof"), ADR-0061

## Context
VECTRA's Phase 1 (`specs/vectra-architecture.md` §4 item 2, approved by Paul 2026-12-19, #1388)
asks for an explicit submission-proof record.

**Northstar already holds the rule in practice:**
- APPLY-008: "a successful network response alone is insufficient".
- ADR-0059: "Network success alone is never proof".
- NS-436: "never infer submission from a network success".

**It accepts two kinds of proof:**
- **A visible confirmation**, read by pure predicates: the adapters' `isConfirmation`,
  `isGenericConfirmation`, `isAshbyConfirmation`, and Oracle's `receipt`. It is stored as
  `submission_proof` in the same transaction as `submitted`.
- **A receipt email** to the application's own tag, from a verified sender, after the latest press
  (NS-427, migration 0179): `mail_receipt_check`, `handoffMailProof`, and the
  `apply_handoff_done_mail_guard` trigger.

**But the final decision is spread out:**
- It is written inline three times: `submit.ts` `drive`, `generic.ts` `driveGeneric`, and the Oracle
  branch.
- Nothing records which proof a submission rests on.
- The network signal (the Ashby POST observer) reaches only a console log.
- The one use of a 2xx is the Greenhouse embed's, as a precondition inside its DOM check: necessary,
  never sufficient.

## Decision
1. **One pure verdict.**
   - `verdictFor({ dom, mail, network })` in `packages/domain` answers `submitted` (by `dom` or
     `mail`) only when the visible confirmation was seen or a qualifying receipt was matched;
     otherwise it answers `needs_human`.
   - `network` (`ok`, `failed`, `unknown`) is an input so callers pass it, and it never changes the
     answer. An exhaustive test pins that.
2. **The three gateway decision points call it**, with their predicates unchanged as `dom`. What
   counts as a visible confirmation does not change. The Greenhouse embed keeps its 2xx as a
   precondition inside its own DOM predicate.
3. **The mail side keeps its authority in SQL.** `clearHandoffByMail` records the verdict
   (`by: "mail"`). `handoffMailProof` and the trigger stay the checks.
4. **The record goes in existing events, with no new table or column.**
   - `apply_submission.submitted` gains `proof: "dom"`.
   - A mail clearing's `handoff.resolved` gains `proof: "mail"`.
5. **The network is a span signal only.**
   - The Ashby observer's result becomes the span attribute `northstar.apply.network_signal` (a
     code), next to `northstar.apply.proof` (the verdict's `by`).
   - No URL, status line, header, body or page text goes anywhere. Nothing network-shaped enters
     `PageState` or the verdict.
6. **Two states now.** A `pending` state for a timed receipt wait needs its own status and ADR
   (VECTRA decisions 3 and 4) and is not part of this one.

## Alternatives considered
- **A per-lock column set on `apply_submission`** (VECTRA's sketch). It needs a migration in the
  one-agent lane and a second copy of facts the ledger already implies. The event code says the
  same, append-only, at no schema cost. It stays the fallback if a reader ever needs it indexed.
- **Counting a 2xx as a third lock.** Forbidden by APPLY-008, ADR-0059 and NS-436.
- **Dropping the Greenhouse embed's 2xx precondition.** It only ever makes confirmation harder,
  never easier, so it can't send an unproven submission. Removing it would loosen a check.
- **Leaving the rule inline.** Three copies can drift. One function with an exhaustive test can't.

## Consequences
- One place states what proves a submission. A future path (a new site, the extension) calls it and
  can't take a network success as proof by accident.
- Each submission's proof is readable from its events: `dom` or `mail`. NS-546's telemetry can read
  it directly later.
- The network signal becomes observable in traces, as codes, for diagnosing; it still decides
  nothing.
- It touches `packages/gateways` and `packages/db` (event payloads only), so it is built when those
  are free of other work.

## Settled on acceptance
1. The proof code goes in the existing event payloads (item 4); no new column set.
2. The Greenhouse embed keeps its 2xx as a precondition inside its DOM check (item 2).
3. Two states now; a `pending` state waits for its own ticket and ADR (item 6).
