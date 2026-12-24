# NS-604: Read-only post-submit mail-receipt confirmation at T+N

Status: draft (SPEC + PLAN only — stops for Paul's approval before any code)
Parent: #1388 (NS-545, VECTRA tracker) · VECTRA audit Phase 3, item 9
(`specs/vectra-architecture.md` on `origin/vectra-step1-audit`, §4 Phase 3, §6 decision 4)
Requirements: APPLY-008 (proof of submission), APPLY-006 (human handoff), APPLY-007, RES-006
(idempotent side effects), INB-007/INB-011 (verified-sender status moves), OBV-001 (one trace
to the confirmation email), NFR-SEC-004 (untrusted text is data)
Rules that apply: ADR-0040 (stored read-only Google grant), ADR-0002 (Approval Gate / gateways),
ADR-0059 (network success is never proof), ADR-0007 (breakers, fail small), ADR-0012 (append-only
event log), NS-320 (read-only grant + google-reads loop), NS-427 (deterministic mail-receipt
reconciliation), NS-321/NS-335 (verified-sender status moves), NS-383 (handoff on every
post-browser stop), NS-436 (never infer submission from a 2xx), NS-121 (never log a code/puzzle),
NS-549 / ADR-0088 (the two-signal proof verdict — **planned in parallel, not yet merged; this
ticket is blocked by it**). `.claude/rules/worker.md`, `.claude/rules/gateways.md`,
`.claude/rules/db.md`.

## Why
When Northstar presses Submit on a form but can read no on-page confirmation, the submission stops
in a "may-have-gone" state (`no_confirmation` / `driver_error` / `outcome_unknown`,
`MAY_HAVE_GONE_REASONS`). A real ATS almost always sends a confirmation email to the application's
own tagged address shortly afterwards. Today NS-427's reconciliation already clears such a stop to
`submitted` whenever that tagged receipt turns up on the ordinary inbox pass, with **no time
bound** — so an application can sit "sending/unconfirmed" indefinitely, and the rule for *when* to
give up waiting and escalate to Paul is undefined (`specs/vectra-architecture.md` §6 decision 4).
NS-604 bounds that wait: it reuses the existing **read-only** grant and receipt reconciliation to
confirm a receipt for a short window T+N, feeds a matched receipt into the NS-549 two-signal proof
verdict (press + mail receipt — never a network 2xx), and at the deadline escalates the already-open
handoff to a visible, pushed `needs_human` item. This is confirmation, not automation: it only reads
mail to confirm a receipt already expected for an application Northstar already pressed Submit on.

## Behavior
After this ticket:

- When a submission ends in a `MAY_HAVE_GONE_REASONS` state with a recorded press
  (`apply_submission_press`), the application's `needs_human` handoff is opened and **visible in the
  feed/Queue immediately, as today** (never a silent drop). NS-604 adds a bounded "unconfirmed"
  grace window of **T+N** (measured from the latest press) during which the stop is treated as
  *awaiting its mail receipt* rather than escalated to Paul.
- A durable T+N timer schedules read-only receipt checks for that application only. Each check runs
  the **existing** NS-427 reconciliation path (`findOlderReceipts` → `readTaggedHandoffMail` →
  `matchesTaggedReceipt` → `recordReceiptCheck` → `clearHandoffByMail`), under the existing
  `google_reads` kill switch, the `google` breaker, and the stored read-only grant
  (`googleReadAccess`). The grant token is swapped inside `packages/gateways`' `src/google/` ports
  and never crosses a workflow boundary.
- A matched receipt on the application's own authenticated tag (`verified_by in ('company','ats')`,
  a positive `mail_receipt_check`) clears the handoff: `needs_human → submitted` by `system`,
  reason `mail_confirmed_handoff` (NS-427). That constitutes the **second proof signal**; NS-604
  records the receipt signal against the NS-549 proof verdict so the application reads as
  two-signal-proven (press + receipt), never network-only.
- If T+N elapses with **no** matched receipt, the timer stops searching and the open `needs_human`
  handoff is escalated: it becomes eligible for the ending/attention push (fixed-code `PushPayload`
  only) so Paul is asked to check the site or his email and finish by hand. The application is
  **never** reported as `submitted` on the press alone (NS-436, ADR-0059).
- Pausing (`google_reads` off, grant broken/missing, `google` breaker open) suspends the checks
  without failing; the next opportunity resumes. The grace window and deadline are derived from the
  durable press time, so a worker restart does not lose or double-escalate.

## Acceptance criteria
- [ ] A may-have-gone submission with a press schedules a T+N receipt-confirmation timer carrying
      **ids only** (candidateId, applicationId, submissionId) — asserted by a workflow/unit test
      and by the Temporal-history input shape.
- [ ] Within the window, a matched tagged receipt clears the handoff to `submitted`
      (`mail_confirmed_handoff`) through the existing `clearHandoffByMail` path, with no new write
      scope requested — test on PGlite + fake Gmail.
- [ ] A network 2xx / `form_posted` true with no receipt never advances status and never satisfies
      the confirmation — test asserts status stays held (NS-436).
- [ ] At T+N with no receipt, the handoff is surfaced for the push exactly once and the application
      stays `needs_human` — test over the push reader.
- [ ] No receipt check runs while `google_reads` is off, the grant is broken, or the `google`
      breaker is open — test asserts the check is skipped, not failed.
- [ ] No event, span, log, push payload, or Temporal input/result/error carries mail text, a
      subject, an address, a code, a company or a title — grep/assertion test over emitted payloads.
- [ ] `pnpm -r lint typecheck test` green in every touched package (`/verify` output pasted in PR).

## Failure modes
- **Gmail slow / down:** the `google` breaker opens; the check is skipped (not failed) and retried
  on the next window opportunity. If the breaker is still open at T+N, the stop escalates to Paul
  anyway (fail small) — the application is never silently assumed sent.
- **Grant missing/broken:** no check runs (`readSealedGoogleGrant` leaves a broken grant out); the
  stop escalates at T+N. A grant the worker cannot open is the existing `grant_unreadable` letter.
- **Receipt never arrives (site sends none):** T+N elapses → visible, pushed `needs_human`; Paul
  checks and finishes by hand. No retry of Submit (NS-453, NS-446).
- **Receipt arrives after T+N:** the ordinary inbox pass (NS-427, no age cutoff) still clears it to
  `submitted` later; NS-604 only bounds the *escalation*, it does not stop the standing search.
- **Worker restart mid-window:** the window is derived from the durable press time, so the timer/
  deadline is recomputed; no double-escalation (idempotent push claim keys, NS-383/NS-204).

## Observability
- Reuse the existing OBV-001 trace from submit → confirmation email; the receipt check joins that
  application's trace by id. One span per check (`<name>`: outcome code + a count only — matched /
  no_match / paused / breaker_open; never a message id's content, address or subject).
- Status move emits the existing `application.confirmed`/`submitted`-via-mail domain events
  (ids, kind, statuses only). The escalation reuses the existing handoff/attention push events.
- No new metric is required; a `verified-via-receipt` count is derivable on read (funnel), left to
  NS-549/the telemetry aggregator — **not** stored here.

## Out of scope
- The NS-549 proof-verdict record/schema itself (built there; NS-604 only feeds the receipt signal).
- Any new application status (`verifying`/`sending`/`unconfirmed`): the existing may-have-gone
  `needs_human` state represents "unconfirmed". Adding a status is a CHECK + `ALLOWED_MOVES` + web
  parity change — **needs Paul** (audit §6 decision 3).
- Any write scope, `gmail.modify`, draft, send, or new OAuth scope (ADR-0040 is read-only forever).
- Following a link from the receipt email, or reading any mailbox beyond the deterministic tagged
  matcher (NFR-SEC-004, NS-121, link-safety). The post-submit receipt uses the deterministic
  tagged-receipt reconciliation, **not** the account-step Verification Catcher.
- Per-site auto-send / lifting the headless freeze (that is NS-551 / ADR-0090).
- A stored telemetry/unconfirmed table (derive, don't store — audit §6 decision 5).

## Open questions
1. **T+N threshold (the audit's decision 4) — proposal for Paul.** Propose **T+N = 2 hours** as the
   "unconfirmed" grace before escalating to a pushed `needs_human`, with the first targeted receipt
   check at **T+30 min** (two inbox cadences) and rechecks each inbox pass until the deadline.
   Reasoning: ATS receipts almost always arrive within seconds–minutes (some light batching to tens
   of minutes); 2h comfortably covers that without leaving Paul wondering, and sits inside the
   existing `ENDING_PUSH_WINDOW_HOURS` (24) push window. Bracket for Paul: 15 min (aggressive, risks
   false escalations) … 24 h (lenient, matches the 19:00 daily batch). Make it a worker setting with
   a default, capped at `ENDING_PUSH_WINDOW_HOURS`. **Agents never set this threshold alone.**
2. **Dedicated timer vs. reuse the 15-min pass (design choice, affects diff size) — needs Paul.**
   The NS-427 reconciliation already runs every 15 min with no age cutoff, so the receipt is already
   found whenever it arrives. Design A (minimal): add only the T+N escalation deadline + push-age
   gate; no new workflow (~120–180 lines). Design B (faithful to "T+N timer"): a per-submission
   durable `receiptConfirm` workflow started from the submission ending (~250–320 lines, new
   workflow + wiring + `WORKER_LOOPS`-style registration + apps/worker tests, risks the ~300-line
   cap). Spec assumes **Design A** unless Paul prefers B.
3. **New application status?** Assumed **no** (reuse may-have-gone `needs_human`). Confirm.
4. **Blocked-by NS-549 (ADR-0088).** The two-signal proof verdict is being planned in parallel and
   is not merged. NS-604 should land after it (or define a thin receipt-signal hook if NS-549 slips)
   — needs Paul's sequencing call; recorded as `Blocked by: NS-549`.
