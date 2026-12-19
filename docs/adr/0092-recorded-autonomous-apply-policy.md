# ADR-0092 — A recorded auto-approval policy for autonomous receipt-verified apply

**Status:** Proposed (agent-drafted under NS-551, #1405; planning only). **Needs Paul's
acceptance — this ADR can never be agent-accepted** (ADR-0016 item 6: an ADR an agent accepts can't
amend or supersede ADR-0002 or the product rules; this policy lives inside ADR-0002's approval
model). · **Date:** 2026-12-19 · **Uses:** ADR-0002, ADR-0003, ADR-0004, ADR-0050, ADR-0088
(NS-549), ADR-0090, ADR-0091.

## Context
ADR-0002 made auto-approval a first-class, recorded concept, not a bypass:

> A deterministic **Approval Gate** turns proposals into approval items and evaluates user-defined
> **auto-approve policies** ... Default policy: everything requires a human.
> — `docs/adr/0002-approval-gate-and-action-gateways.md`

> **Action Gateways** (Apply, Mail, Calendar, GitHub) are the only components with side-effect
> capability. Each call must carry an `approvalId` or `policyDecisionId` that the gateway verifies
> against the Gate, plus an idempotency key.
> — `docs/adr/0002-approval-gate-and-action-gateways.md`

ADR-0050's "Your profile only" rule already produces a recorded `decided_by='policy'` decision that
`submitGeneric`/`submit.ts` re-check at send (`submittedVia='auto'`). NS-551 wants an **autonomous
receipt-verified** send on the no-gate sites admitted by ADR-0090, bounded by the per-site cap of
ADR-0091, and **auto-paused by a per-site breaker when a batch stops verifying**. This ADR defines
that policy and states plainly: **the Gate is kept, not removed** — this is a recorded decision the
gateway verifies, exactly as ADR-0002 requires. AGENTS.md's "Approval is architecture" rule holds:

> Anything that submits a form, sends an email, writes a calendar or opens a PR under Paul's name
> goes through the Approval Gate. Gateways refuse calls without an `approvalId` or `policyDecisionId`
> (ADR-0002). Agents propose and never hold outbound credentials.
> — `AGENTS.md`

This policy is that recorded `policyDecisionId`, verified by the gateway — not a bypass; provenance
validation (ADR-0004) still runs on every package.

## Decision
1. **A new recorded auto-approval policy** evaluated by plain code beside `evaluateProfileRule`
   (`packages/domain/src/approval.ts`), filed as a `decided_by='policy'` decision in
   `packages/db/src/approval-write.ts`, and **re-checked at the moment of acting** in
   `packages/gateways/src/apply/generic.ts` and `packages/gateways/src/apply/submit.ts` (as the
   profile-only re-check is today, so a mistake there can't send one unseen). The gateway calls
   `verifyApproval` with the SHA-256 of exactly what it is about to send; no side-effect capability
   exists outside `packages/gateways`.
2. **It approves a send only when all hold:**
   - the package is **"Your profile only"** per ADR-0050 (`profileOnly===true`, re-derived from
     storage, honesty floors intact) — this policy does **not** widen what auto-sends;
   - the posting is on a **site admitted by ADR-0090** (`headlessSendSite` true for that host behind
     a recorded receipt);
   - it is within the **ADR-0091 per-site cap** and all existing pacing/dedupe/idempotency guards;
   - **ADR-0004 provenance validation passes** (no fabrication) — plain code, no LLM in the path.
3. **The Gate stays.** `verifyApproval` (`packages/db/src/approval-write.ts`) checks kind, subject,
   withdrawn, `contentSha256`, the undo window and `effective_at<=northstar_gate_now()`; inside the
   2-minute undo window it returns `UndoWindowOpen` and the gateway cannot send. The database
   re-checks the stored facts at commit (a trigger on the pattern of `approval_policy_profile_check`,
   held equal to the Gate's code by `packages/db/src/profile-rule-sql.test.ts`), so code and database
   agree. The new approval kind is a
   schema change through the single-agent migration lane; every table/query is `candidate_id`-scoped.
4. **Receipt is the authority, two signals.** A run records submitted/confirmed only on the strict
   on-page receipt (`isAshbyConfirmation`/`isGenericConfirmation`) **or** the mail-confirmed receipt
   (`clearHandoffByMail` + `handoffMailProof`/`mail_receipt_check`,
   `packages/db/src/handoff-mail-write.ts`, `packages/db/src/mail-receipt-write.ts`). The **two-signal
   proof verdict (ADR-0088 / NS-549)** records the combined verdict. Never a network 2xx, never a
   field marked valid/invalid (NS-436/NS-529). The confirmation email is the employer's to send; with
   neither receipt the run ends `needs_human`, never auto-reported as submitted.
5. **Own kill switch, own breaker.** The policy gets its own pausable switch under
   `SUBSYSTEM_PATTERN` (e.g. `agent:<canary>`, `packages/db/src/resilience-schema.ts`) in addition to
   the master `auto_apply` switch (`packages/db/src/kill-switch-write.ts`), both read per-action in
   `admit()` (`packages/gateways/src/apply/guard.ts`); a throwing check holds the submission back
   (fail safe). A **per-site breaker** reads the NS-546 verified-submit / silent-failure telemetry and
   the NS-549 verdict and **auto-pauses an admitted site when a batch's verified-submit rate drops**
   below a Paul-set threshold — so a bad batch halts before it grows.
6. **The NS-416 undo window is kept and visible.** Every auto-send is listed while inside its 2-minute
   undo window (`readUndoableAutoApprovals`, `packages/db/src/auto-approved-read.ts`; the
   `GET /approvals/auto-approved` endpoint in `apps/api/src/approvals.ts`, backed by the
   `autoApproved` port in `apps/api/src/approval-ports.ts`; the Activity countdown,
   `apps/web/src/auto-approved.ts`), with Undo re-checked by the Gate. The "Application sent" push
   fires per send.
7. **Canary first, widen one site at a time.** The policy admits its first site (ADR-0090) at the
   ADR-0091 canary cap of 1–2/day; a second and third site are admitted only after the prior site's
   canary window runs clean, each a separate `agent-filed` follow-up and a separate ADR-0090
   amendment. Every hold/skip reason is mirrored in
   `packages/db/src/auto-submit-blocker-read.ts` so Status reports it.
8. **In-flight behavior is bounded, not instant.** `auto_apply`/`admit()` gate the **next** claim; a
   press already running is bounded by the claim lease (`CLAIM_STALE_AFTER_MS` → `outcome_unknown`,
   never retried) and the undo window, not by the switch. RES-008's "≤10s stop" holds at the loop
   level (no new claims); the in-flight press finishes to receipt/handoff. (Whether to add a
   cooperative abort — NS-551 Section 6.4, Paul decides.)

## Consequences
- + Autonomous receipt-verified apply on an admitted site, as a recorded decision the gateway
  verifies — the Gate, provenance, idempotency, undo window and kill switches all stay.
- + A bad batch auto-pauses before it grows (the per-site breaker on verified-submit telemetry).
- − A new approval kind, policy evaluator, DB trigger, switch and breaker — each a slice through the
  migration lane; a diff over ~300 lines or a file outside the plan is "decide and record"
  (ADR-0016 item 4).
- − More real submissions scale inbox/funnel load (bounded per employer by ADR-0091).
- We must keep: the Gate and `verifyApproval` in the path; provenance on every package; receipt as
  the only proof (two-signal, never a 2xx); the honesty floors; the per-site cap and breaker; the
  undo window; `candidate_id` scoping everywhere.

## Alternatives considered
- **Widen "Your profile only" to drafted content.** Rejected — the no-fabrication /
  approval-is-architecture line, not a throughput knob (`specs/autonomy-tradeoffs.md` §1, §4).
- **Reuse the ADR-0050 profile-only policy unchanged for the canary.** Rejected: it has no per-site
  admission, no per-site breaker on verified-submit telemetry, and no canary cap; a separate recorded
  policy keeps the autonomous path observable and independently pausable.
- **Infer success from a 2xx / `form_posted` to raise the verified rate.** Rejected — receipts stay
  the authority (NS-436/NS-529).
