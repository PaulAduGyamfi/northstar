# NS-376: Crash repair finishes an application left at submitting and keeps a submission's proof

Issue: #797 (agent-filed, Parent: #794, robustness audit item 22). Requirements: RES-006, RES-007,
APPLY-006. Rules: ADR-0002, ADR-0007.

## Problem

The Apply Gateway records a submission's ending in the ledger, then moves the application in its
own transaction (`packages/gateways/src/apply/submit.ts`).

- **Crash after the ledger write.** If the run dies between the two writes, the application stays
  at `submitting` for good. The ledger says `submitted` with proof, or `needs_human` for a stop
  after the browser opened. The stale-claim sweep repairs only `outcome_unknown` closes
  (`listHalfClosedClaims`, NS-177).
- **Failed proof write.** A proof write that throws turns a real submission into `outcome_unknown`
  and loses its proof. Postgres refuses a NUL character in `text` and `jsonb` on every try
  (SQLSTATE 22021, 22P05). So a confirmation page holding one fails forever.

## Change

1. **Ledger read.** `listHalfFinishedClaims` (`packages/db`, read-only) lists claims whose
   application is still at `submitting` and whose ledger ended. That is either `submitted`, or
   `needs_human` for any reason but `outcome_unknown` (NS-177's) and `status_conflict` (which
   never moved the application). Each comes with `submittedVia`, from its decision's
   `decided_by`: `auto` for a policy's decision, `approved` for Paul's. It lists one only while the
   application's newest status move is that claim's own move into `submitting` (`applyMoveKey`'s
   key). The state machine allows `needs_human` → `submitting`, so a later resume must never be
   undone by an old ending (security review). At most `HALF_FINISHED_PER_PASS` (50) a pass.
2. **Sweep.** `sweepStaleClaims` finishes each of those moves (`finishHalfEnded`). It uses the
   run's own key (`applyMoveKey`) and `submittedVia`, so a move the run did make replays. An
   application that moved on meanwhile is left alone.
   - The span gains `northstar.apply.finished_count`.
   - The moved application's event is its one feed line.
3. **Proof fallback.** `keepProof` (`submit.ts`) tries the proof three ways and stops at the
   first that works:
   - as captured;
   - with NULs replaced by U+FFFD (`cleanedProof`, the HTML and every typed name and value);
   - also with an empty screenshot.

   A refusal (`NotInProgress`) is answered at once. The span gets `northstar.apply.proof_kept`
   (`full`, `cleaned`, `no_screenshot` or `none`) and each error's class, never a value. If all
   three throw, the last error stands, and the claim ends through the stale sweep as before.

No migration. The ledger's `status` and `reason` lists are unchanged.

## Tests

Each crash point in the run gets a test:

- **Crash after the ledger, before the move:** for proof, then submitted (`submit-db`); and for a
  CAPTCHA stop, then needs_human. A sweep run twice reaches the right status with one move event.
- **A page with a NUL:** the proof is stored with U+FFFD.
- **A screenshot write that keeps failing:** the proof is kept without the screenshot.
- **The ledger read:** what it lists and what it leaves out (`apply.test.ts`).
- **The sweep on the real write paths** (`sweep-db`): Paul's `submittedVia`, needs_human, safe to
  repeat, and an application that moved on is left alone.

The existing claim-only crash (outcome_unknown) stays covered by NS-143's and NS-177's tests.

## Out of scope

- **A claim the sweep closed as `outcome_unknown` while a very slow run was still in the
  browser.** That run's proof write is refused (`NotInProgress`), and it still throws. Making that
  visible as "it went out" needs a ledger change, so it gets its own ticket.
- **The replay paths of `submitApplication` and `submitGeneric`** still answer the ledger's
  ending without moving the application. The sweep, every 5 minutes, finishes it.
