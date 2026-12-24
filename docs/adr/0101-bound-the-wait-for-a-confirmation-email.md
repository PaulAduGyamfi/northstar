# ADR-0101 — Bound the wait for a submission's confirmation email before asking you

**Status:** Proposed · **Date:** 2026-12-24 ·
**Builds on:** ADR-0040 (stored read-only Google grant), ADR-0088 (two-signal proof verdict),
ADR-0059 / NS-436 (a network success is never proof), NS-427 (tagged mail-receipt reconciliation),
NS-383 (a handoff and a push on every post-browser stop)

## Context
When Northstar presses Submit but reads no on-page confirmation, the submission stops in a
"may-have-gone" `needs_human` (`no_confirmation` / `driver_error` / `outcome_unknown`). A real ATS
almost always emails a confirmation to the application's own tag within seconds to minutes, which
the NS-427 reconciliation (read-only, under the `google_reads` switch and `google` breaker) already
clears to `submitted` on its own — but with **no time bound**: today the handoff's push goes out at
once (NS-383), asking Paul to check an application that was about to confirm itself, and there is no
defined deadline for when to give up waiting and escalate (VECTRA audit §6 decision 4).

The spec proposed, and Paul approved the plan ("NS-604 only"), a grace window **T+N = 2 hours**
(the reconciliation runs every 15 minutes, so the first check falls well inside it), capped at the
24-hour ending push window, as a worker setting with that default. Agents never set this threshold
alone; this records Paul's approved default and leaves it his to change. It stays Proposed until he
accepts it.

## Decision
1. **A bounded grace window.** A pressed may-have-gone stop is *awaiting its receipt* for
   `WORKER_RECEIPT_CONFIRM_MINUTES` (default 120; 0 to `ENDING_PUSH_WINDOW_HOURS` × 60; 0 escalates
   at once) from its latest `apply_submission_press`. During it the handoff is **held back from the
   push only** — its card stays visible in the Queue (never a silent drop). The window is derived
   from the durable press time, so a restart never loses or double-escalates it.
2. **Confirmation, not automation.** Northstar only *reads* mail to confirm a receipt already
   expected for a submission it already pressed Submit on. No new OAuth scope, write path,
   `gmail.modify`, status, table or workflow: it reuses the read-only grant (ADR-0040) and the
   NS-427 reconciliation, which already runs every 15 minutes (Design A).
3. **Receipt-verified only.** A matched tagged receipt clears the stop to `submitted` through the
   existing `clearHandoffByMail` path and is the second NS-549 proof signal (`proof: "mail"`). A
   network 2xx / `form_posted` true is never proof and never advances status (ADR-0059, NS-436).
4. **Escalate at the deadline.** T+N with no receipt surfaces the handoff for the ending push (a
   fixed-code `PushPayload`, ids and codes only) so Paul finishes by hand. A stop with no press
   never went out, so nothing holds it back. A late receipt is still cleared by the standing
   reconciliation; this only bounds the escalation.

## Alternatives considered
- **Push at once, as today.** Asks Paul about applications that confirm themselves moments later.
- **Never escalate.** Leaves a genuinely lost submission "unconfirmed" with no push (audit §6-4).
- **Design B: a per-submission durable `receiptConfirm` workflow.** A new workflow and wiring for
  timing the reconciliation already provides; heavier for no behaviour the push-age gate lacks.

## Consequences
- Paul is told only about submissions that genuinely need him, at the cost of up to T+N before a
  truly lost one is pushed. The default (2 h) is his to tune (bracket: 15 min … 24 h).
- No new metric is stored; a verified-via-receipt count stays derivable on read (NS-549).
