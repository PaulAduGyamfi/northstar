# VECTRA architecture audit (Step 1)

Status: **Step 1 audit only. Stops here for Paul's approval.** Nothing is built or
spec'd into tickets from this document until Paul says so.

This maps Paul's VECTRA brief (a 7-plane "zero-touch universal job submission engine")
against Northstar as it stands today. It is built from six verified audits of the repo
(planes 1, 2-4, 5, 6, 7, and the rulebook). Where a VECTRA idea already exists under a
Northstar name, this says so and maps it rather than proposing a duplicate. Where a VECTRA
idea crosses an accepted rule, it goes in **Out of scope, and why** and is not designed
anywhere else, not even as "later".

Simple reading of the verdict: **most of VECTRA already exists in Northstar under different
names, built more conservatively.** The genuinely new, compliant work is a telemetry/metrics
surface, a formalised submission-proof record, a deterministic knockout/eligibility policy
layer, a self-critique pass for drafted answers, and offline replay tests. The parts that
make VECTRA sound novel — stealth browsers, residential proxies, CAPTCHA solving, auto
account creation, inferring submission from a network 2xx, and removing the Approval Gate —
are forbidden by accepted ADRs and are out of scope.

---

## 1. Summary

| | |
|---|---|
| **Fits, already built** | Durable saga (Temporal), event-sourced state machine, idempotency + duplicate-submit guard, kill switches, breakers, the Approval Gate (pre-flight), vault (origin-locked by AAD), verification catcher, DOM-confirmation proof, mail-receipt reconciliation, deterministic grounding/provenance, prompt-injection structure, funnel/pipeline metrics. |
| **Fits, new & compliant** | A run-telemetry metrics surface (verified-submit / silent-failure / autonomous-completion / field-fill rates), a formalised two-signal submission proof, a deterministic knockout/eligibility policy layer, an answer self-critique pass (ANS-009), a shared recorded-shape widget-filler library, offline replay tests, synthetic adapter/freshness canaries. |
| **Out of scope (forbidden)** | Stealth browsers, fingerprint spoofing, residential proxies, bot-evasion jitter, CAPTCHA solving, auto code/magic-link extraction to clear gates, auto account creation, following URLs from email, background LinkedIn loading, submission without the Approval Gate, network-2xx as submission proof, model-driven (vision) actions, self-healing/learned locators. |

VECTRA planes 2 and 5 are almost entirely out of scope. Planes 1, 6 and 7 map cleanly onto
existing abstractions plus a small amount of compliant new work. Planes 3 and 4 map onto the
existing deterministic readers and recorded-shape fillers, but the headless-send freeze
(ADR-0078) and the directive's freeze on headless DOM micro-fixes cap new fill work to the
extension's user-present path and to offline replay tests.

---

## 2. Current-state map, per plane

Legend: **keep** = product invariant, do not touch; **refactor** = reshape an existing
abstraction; **missing** = compliant gap worth building; **OOS** = see section 5.

### Plane 1 — durable saga, state machine, queue, idempotency, pre-flight, dup-guard, kill switch

| Existing file | What it does | Verdict |
|---|---|---|
| `apps/worker/src/workflows/submission.ts` | Durable saga: waits on the Gate's approval signal, then calls submit on durable timers. **This IS VECTRA's durable saga.** | keep |
| `packages/db/src/transition-application.ts` | Status change + domain event in one transaction (outbox), conditional on expected `from`. | keep |
| `packages/db/migrations/0002_domain_event_append_only.sql` | Append-only `domain_event`, `UNIQUE(candidate_id, idempotency_key)`. The event log. | keep |
| `packages/domain/src/application-status.ts` | 14-status machine + `ALLOWED_MOVES`; DB mirrors it in a CHECK. | keep / refactor (a `verifying` status is an open question) |
| `apps/worker/src/queues.ts` | Per-domain Temporal task queues (bulkheads, ADR-0007). VECTRA's queue. | keep |
| `packages/db/src/apply-write.ts` | `claimSubmission`: idempotency + requisition dup-guard + per-ATS pacing + daily cap. | keep / refactor (per-host lanes, within APPLY-007 caps) |
| `packages/db/src/apply-schema.ts` | DB-level dup-guard uniques + "may-have-pressed" press rows. | keep |
| `packages/db/src/kill-switch-write.ts` | Per-subsystem append-only kill switches (`auto_apply` stops submission). | keep |
| `packages/db/src/resilience-schema.ts` | `dependency_breaker`, `kill_switch`, `dead_letter`. | keep |
| `packages/gateways` | Pre-flight = the Approval Gate: `requestPackageApproval` / `verifyApproval` re-check the package hash. | keep |

**Missing (compliant):** a consolidated, observable **pre-flight step** that bundles the
checks the saga already does separately (posting open, package hash unchanged, dup-guard,
kill-switch) into one span; a **silent-failure metric** derived from existing `needs_human`
reasons and `dead_letter` rows. Both reinforce "never a silent drop".

### Plane 2 — browser engine, proxy, pacing

| Existing file | What it does | Verdict |
|---|---|---|
| `packages/gateways/src/apply/browser/launch.ts` | Headless Chromium, **default UA, no stealth, no fingerprint change** (ADR-0003). | keep (invariant) |
| `packages/gateways/src/apply/browser/checking-proxy.ts` | Loopback CONNECT:443 SSRF/DNS-rebinding guard (ADR-0042). **Protective, not a residential/egress proxy.** | keep (invariant) |
| `packages/gateways/src/apply/guard.ts` | Per-ATS pacing + daily caps (`ApplyLimits`). Politeness, not evasion. | keep |

Everything VECTRA plane 2 adds (dual stealth engines, residential proxies, fingerprint
normalisation, bot-evasion jitter) is **OOS** (section 5). There is no in-scope plane-2 work.

### Plane 3 — perception

| Existing file | What it does | Verdict |
|---|---|---|
| `packages/gateways/src/apply/browser/collect.ts` | In-page DOM read (selects, radios, react-select by `aria-controls`), challenge **signals** only. | keep |
| `packages/gateways/src/apply/browser/generic-collect.ts` | General reader; locator = unique name → unique id → `@<index>` place; aria/roles/visibility. Page text is the employer's, hashed, never sent to a model. | keep |
| `packages/gateways/src/apply/diagnostic.ts` | Final-page screenshot + fixed step codes; **never fed to a model, never in a span/log/event**. | keep (invariant) |

**Missing (compliant):** a fuller accessibility-attribute read **by plain code** (the
compliant subset of VECTRA's "AXTree perception"), as long as no model and no screenshot
drives the action. Set-of-Mark vision is **OOS**.

### Plane 4 — locating, form loop, widgets

| Existing file | What it does | Verdict |
|---|---|---|
| `packages/gateways/src/apply/browser/generic-browser.ts` | Bounded read → fill → read-back → re-read (`sameFormAfterFill`, NS-493) → re-read before click (NS-256). A 2-3 pass verify, **not** a reactive tick loop. Refuses any generic combobox. | keep / refactor |
| `packages/gateways/src/apply/browser/ashby-fill.ts`, `lever-place.ts`, `accounts/oracle-site.ts` | Per-site combobox/place primitives, each tied to a **recorded shape**. | refactor → shared widget-filler lib |
| `apps/extension/src/prefill.ts`, `by-hand.ts` | Extension fill engine (ADR-0048/0084): fill by exact name/label, tick, dropdowns, dates; never file/submit/button; re-checks host+path in page. | keep |
| `apps/extension/src/attach.ts` | Armed file upload, one visible input, read back once, never retries. | keep |
| `.claude/rules/gateways.md` (`mapLaterPage`, `MAX_GENERIC_PAGES`) + `apps/extension/src/page-tally.ts` | Multi-page filling from approved `laterPageValues`, press once per page. | keep |

**Refactor:** generalise the three per-site combobox/place/date primitives into one shared
**recorded-shape widget-filler library** — the compliant analogue of VECTRA's "micro-skill
graph": reuse without a learned or self-healing heuristic, each site still gated by a
recording. **Missing (compliant):** a generic (non-Ashby/Oracle) combobox filler in the
*extension/user-present* path (single exact-text `role=option`, checked before and after the
press), and `@<index>` place-field filling, each behind its own recording and spec.
10-tier self-healing and SkillWeaver are **OOS**.

> **Freeze note.** ADR-0078 freezes headless sending to Greenhouse, Ashby, Lever,
> SmartRecruiters, and the directive freezes headless DOM micro-fixes. So any new plane-3/4
> fill work targets **the extension's user-present fill path and offline replay tests, not
> headless sending.** Lifting the freeze for a site needs a recorded confirmation page +
> receipt check + an ADR-0078 amendment, which is Paul's decision.

### Plane 5 — identity, email, vault, accounts, CAPTCHA

| Existing file | What it does | Verdict |
|---|---|---|
| `packages/gateways/src/vault/open.ts`, `store.ts`, `seal.ts`, `reveal.ts` | The only decrypt; AES-256-GCM; AAD binds each secret to candidate+tenant+role+domain. **This IS VECTRA's origin-locked vault.** | keep (invariant) |
| `apps/api/src/vault-reveal.ts` | Owner reveal: session + fresh passkey + kill-switch + rate cap. | keep |
| `packages/inbox/src/verify/catcher.ts`, `extract.ts`, `link-safety.ts`, `model-pick.ts` | The Verification Catcher = VECTRA's OTP/magic-link interception, but session-bound, allowlisted, single-use, never logged. | keep (invariant) |
| `packages/gateways/src/apply/accounts/run.ts`, `verification.ts` | Account steps **inside one Gate approval per employer**; challenges never solved. | keep (invariant) |
| `packages/gateways/src/verification.ts` + `apps/api/src/verification.ts` | Live Ashby/Lever handoff (ADR-0061): human completes a visible challenge in-session. | keep (invariant) |
| `packages/gateways/src/vault/google-grant.ts` + ADR-0040 | Read-only Gmail/Calendar grant for reading verification mail. | keep |

VECTRA's "CAPTCHA solver bus", "auto account creation" as zero-touch, and autonomous
code/magic-link extraction to clear gates are all **OOS** — the compliant forms (human
handoff, one-tap-per-employer account creation under the Gate, read-only reconciliation)
already exist. **Missing (compliant):** account/verification flows for more ATSs (iCIMS,
Taleo, SuccessFactors, SmartRecruiters), each arriving with its own recording; a post-submit
read-only mail-receipt confirmation (see Plane 7).

### Plane 6 — answers, policy, grounding, injection

| Existing file | What it does | Verdict |
|---|---|---|
| `packages/domain/src/question-canon.ts` | Question canon + `FACTUAL_FIELDS` + eligibility guards. The closest thing to a "candidate policy graph", but a flat canon + word rules. | keep / refactor |
| `packages/domain/src/factual-answer.ts`, `country-eligibility.ts` | Eligibility answered **only from Paul's typed settings**, never guessed, always `needsReview`. | keep (invariant) |
| `packages/domain/src/question-match.ts`, `question-reuse.ts` | Plain matcher + reuse policy; disguised/negated/ambiguous forced to "new". | keep |
| `packages/profile/src/answer/*` + `packages/domain/src/answer-grounding.ts` | `validateAnswerDraft` = the deterministic provenance/entailment check (ADR-0004). | keep |
| `packages/llm/src/untrusted.ts` + `packages/prompts/.../answer-draft`, `form-map` | `untrustedBlock` + in-prompt injection instructions. The injection firewall is **structural**. | keep |
| `packages/db/src/answer-schema.ts`, `answer-write.ts`, `migrations/0138_policy_answer.sql` | Append-only answer bank + grounded-answer policy approval (NS-365). | keep |
| `packages/funnel/src/report.ts` (`looksLikeKnockout`) | The only "knockout" concept today: a **read-only funnel diagnostic**, not an apply-time abort. | keep |

**Missing (compliant):** ANS-009 **self-critique pass** (flag generic/cliché/uncited/
style-drift; flag only, never auto-approve) — spec'd but unbuilt; a richer voice/cliché
flagging layer; company-specific grounded drafting. An LLM "entailment gate" that *approves*
and an autonomous "ineligibility abort" are **OOS** / open questions — any model check can
only supplement `validateAnswerDraft` and route to Paul.

### Plane 7 — submission proof, failure evidence, drift breaker, telemetry

| Existing file | What it does | Verdict |
|---|---|---|
| `packages/db/src/apply-schema.ts` (`submission_proof`, `submission_diagnostic`) | Append-only DOM-confirmation + evidence; field values never leave the DB. | keep |
| `docs/history/apply-gateway.md` (`isConfirmation`/`shownWords`) | Confirmation from visible `innerText` on a known path (NS-395). | keep |
| `docs/adr/0059-ashby-post-click-diagnostics.md` | "Network success alone is never proof." | keep (invariant) |
| `packages/db/src/mail-receipt-write.ts` + `packages/funnel/src/receipt-search.ts` | Deterministic mail-receipt reconciliation (NS-427). The email-receipt lock, handoff-only today. | keep / refactor |
| `packages/domain/src/pipeline-metrics.ts`, `packages/funnel/src/report.ts`, `diagnostics.ts` | Derived funnel/response/`submittedVia` metrics; `MIN_SAMPLE=20`. The business-SLI analogue. | keep |
| `packages/db/src/spend-write.ts` | `llm_spend` (cost per route/tier; latency not measured). | keep |
| `packages/db/src/resilience-event.ts` | Spans + domain events (names/counts/codes only). The whole OTel surface today (spans only, no Meter). | keep / refactor |
| `packages/db/src/submission-redrive.ts` | Paul's "Try again" without double-submit (NS-385). | keep |
| `packages/gateways/src/apply/test/recorded.ts` | Synthetic structure-only ATS recordings replayed with network black-holed. The offline-replay analogue. | keep / refactor |
| `packages/domain/src/breaker.ts` | Circuit breaker (ADR-0007). The drift-breaker analogue (dependency-level). | keep |

**Missing (compliant):** the metrics surface (verified-submit / silent-failure / field-fill
/ autonomous-completion rates), a formalised **two-signal** proof (DOM + T+15m receipt, never
network-2xx), OTel Meter instrumentation + dashboards (OBV-004/006, unbuilt), synthetic
probes/canaries (OBV-008), a PII-scrubbed evidence export for a handoff engineer (OBV-010),
latency-per-tier from existing spans.

---

## 3. Package & schema design (in-scope parts only)

### 3.1 Package boundaries (reuse the existing layout)

No new top-level packages. The reserved names stay reserved:

- `packages/agents`, `ats-adapters`, `ui`, `ops/` — **do not create.** ATS adapters already
  live under `packages/gateways/src/apply/adapters/` (per `.claude/rules/gateways.md`); any
  OTel-dashboards-as-code work (`ops/grafana`, OBV-006) and the SkillWeaver-shaped
  `packages/agents` each **need Paul** and the ticket that requires them.
- **Telemetry metrics** → a reader/aggregator in `packages/funnel` (where derived metrics
  already live) and, if a stored snapshot is wanted, a schema in `packages/db`.
- **Knockout/eligibility policy** → extend `packages/domain/src/question-canon.ts` and
  `profile_setting` semantics; no new package.
- **Shared widget-filler library** → a module under `packages/gateways/src/apply/browser/`
  that the per-site primitives and the extension path both call.
- **Self-critique pass (ANS-009)** → `packages/profile/src/answer/` + a versioned prompt in
  `packages/prompts/`, with a deterministic post-check in `packages/domain`.

### 3.2 DB additions

Every rule below is from `.claude/rules/db.md` and the audits. **Every table is scoped by
`candidate_id uuid` (FK to `candidate`), with same-candidate composite FKs; append-only
tables keep a `<name>_reject_change` trigger and the migration ends with
`SELECT northstar_grant_app_role();`. Codes/counts/ids/hashes/micro-dollars only — never field
values, labels, employer text, URLs, hosts, screenshots or page text (NS-537).** Next free
migration number is **0194**; **one agent at a time** touches `packages/db` migrations, and a
schema file must be listed in `drizzle.config.ts` with a snapshot entry
(`snapshot-coverage.test.ts`, NS-503). A new table is a schema change = **stop/decide**
(autonomous lane) and **needs Paul**.

**Preferred: derive, don't store.** The audits are consistent that funnel/pipeline metrics
are *derived on read and never stored*. Verified-submit, silent-failure, field-fill-accuracy
and autonomous-completion rates are all derivable from the existing append-only ledger
(`apply_submission` + `submission_proof` + status + `submittedVia` + press rows). The first
choice is a **read-only aggregator**, not a new table.

If Paul wants a **stored** snapshot (VECTRA's `telemetry_runs`), it would be:

```ts
// packages/db — append-only, candidate-scoped, codes/counts/hashes only.
type TelemetryRun = {
  id: string;                 // uuid
  candidateId: string;        // NOT NULL, FK -> candidate (Q-02: every row is a candidate's)
  applicationId: string;      // FK, composite (applicationId, candidateId)
  ats: string;                // adapter code, not a host/URL
  verified: boolean;          // DOM confirmation or mail receipt present
  silentFailure: boolean;     // pressed/may-have-pressed with no readable receipt
  submittedVia: "auto" | "approved" | "handoff";
  fillAccuracyNum: number;    // count of fields matching the approved package
  fillAccuracyDen: number;
  latencyMs: number | null;   // from spans; no PII
  costMicroUsd: number | null;
  capturedAt: Date;
};
```

A stored-snapshot path breaks the "derived, never stored" pattern and adds a migration-lane
dependency, so it is an **open question for Paul**, not a default.

**Formalised submission proof (Plane 7).** Reuse the existing `submission_proof` /
`submission_diagnostic` / `mail_receipt_check` chain rather than reinvent it. If a per-lock
status is wanted, add an append-only column set recording which signals were seen (DOM
marker, mail receipt) and a verification state — **network-2xx is never a lock**, only a span
signal. Interface sketch:

```ts
type ProofSignals = {
  domConfirmed: boolean;      // shownWords on a known path (NS-395)
  mailReceipt: boolean;       // handoffMailProof on the authenticated tag (NS-427)
  networkOk: boolean;         // telemetry ONLY; never advances state (NS-436)
};
// submitted requires domConfirmed || mailReceipt; uncertainty -> needs_human.
function verdictFor(s: ProofSignals): "submitted" | "needs_human";
```

**Knockout/eligibility policy (Plane 6).** No mutable graph table. Extend
`profile_setting` (append-only, newest-per-field wins) and the canon; answers stay
`needsReview`, disguised/negated/ambiguous still route to Paul. A model-based "entailment
gate" must plug into `approval_decision_guard` (migration 0138), never a parallel approval
route, and can only route to Paul.

**Skill/fixture registry (Plane 4 / 7 replay).** Offline replay uses **synthetic**
(`example.com`) recorded shapes (the existing `recorded.ts` pattern), not captured HAR with
real cookies/tokens. If a registry of recorded shapes is persisted, it is append-only,
candidate-scoped, and holds structure codes only — not captured page bytes.

---

## 4. Phased build order (compliant phases)

Each slice is ticket-sized. **This whole section is a proposal pending Paul's approval and the
plan step of each ticket.** No dependency, schema change or new ADR below is adopted here;
each is flagged `needs Paul`.

### Phase 1 — Observability: telemetry + formalised proof + evidence (lowest risk, highest value)

Builds on data that already exists; touches no submission behaviour.

1. **Read-only submission-metrics aggregator** in `packages/funnel`: verified-submit rate,
   silent-failure rate, autonomous-completion (`submittedVia`), field-fill accuracy, per-ATS,
   candidate-scoped, obeying `MIN_SAMPLE=20`. *ADR:* new ADR for the metric definitions and
   the "derive vs store" choice (`needs Paul`). *Paul approves:* metric definitions; whether
   stored or derived.
2. **Formalised two-signal proof record**: make `verdictFor` explicit over the existing
   `submission_proof` + `mail_receipt_check` chain; network-2xx recorded only as a span
   signal. *ADR:* amend/annotate ADR-0059's proof rule (`needs Paul`; ADR-0059 is accepted).
3. **PII-scrubbed evidence export (OBV-010)**: package the already-scrubbed
   `submission_diagnostic` for a handoff engineer; codes/counts/hashes only. *Paul approves:*
   retention policy for evidence bundles.
4. **Latency-per-tier** from existing spans (OTel Meter). *Needs Paul:* OBV-004 Meter layer;
   no `ops/` folder without its ticket.

### Phase 2 — Policy & answers on the allowed path

5. **Deterministic knockout/eligibility policy** extending the canon + `profile_setting`;
   still answers only from typed settings, still `needsReview`. *ADR:* amends ADR-0004 surface
   → **cannot be an agent-accepted ADR** (ADR-0016 item 6); `needs Paul`.
6. **ANS-009 self-critique pass** (flag-only). Off by default, no caller until Paul wires it.
   *ADR:* prompt/model trade-off ADR + eval set (`needs Paul`).
7. **Bounded reactive fill improvements on the extension path only**: a generic combobox
   filler and `@<index>` place filling, each behind a recording. *Freeze:* extension
   user-present path + replay tests only, not headless sending.

### Phase 3 — Human-handoff improvements (not automation)

8. More ATS **account/verification recordings** (iCIMS, Taleo, SuccessFactors,
   SmartRecruiters), each under one Gate approval per employer, challenges still handed off.
9. **Read-only post-submit mail-receipt confirmation** at T+N reusing the existing read-only
   grant + catcher (read-only; never a new write scope). *Open question:* how long an
   application stays "sending/unconfirmed" before `needs_human`.

### Phase 4 — Offline replay + test-gated repair

10. **Offline replay corpus** of synthetic ATS shapes (extend `recorded.ts`); a "replay
    corpus coverage" metric over synthetic fixtures only.
11. **Synthetic adapter dry-run + freshness canary + token-validity probes** (OBV-008) as
    **detection/alerting only** — never auto-patching the live submit path. Any repair lands
    through the normal PR + reviewer + green-checks flow; a quarantined adapter falls back to
    assisted apply (RES-003).

---

## 5. Out of scope, and why

Northstar will **not** build these. Each crosses an accepted rule. They are not designed
anywhere else in this document, not even as "later" or "optional". Each line gives the rule
source quote from the audits and the compliant alternative that already exists.

**Stealth / dual-engine browser (Camoufox, Patchright, stealth plugins).**
Source: ADR-0003 — *"**No** CAPTCHA solving services, fingerprint spoofing, or stealth
plugins."* Also `launch.ts`: *"The default user agent, no stealth plugin and no fingerprint
changes (ADR-0003)."* Compliant alternative: the single headless Chromium with default UA;
durability comes from the ADR-0078 receipt freeze and the human handoff, not stealth.

**Fingerprint normalisation / spoofing.** Source: NFR-TOS-002 — *"No CAPTCHA solving,
bot-detection evasion, or fingerprint spoofing (ADR-0003)."* Compliant alternative: UA and
fingerprint stay default; this requires amending accepted ADR-0003, which is on the "never
edit accepted ADRs" list.

**Residential / ISP proxy rotation.** Source: ADR-0042 / `checking-proxy.ts` — the only proxy
is the loopback checking proxy: *"Only `CONNECT` to port 443 ... refuses the tunnel unless
every answer is public."* Compliant alternative: that protective SSRF proxy; no identity-masking egress proxy.

**Randomised "human-like" jitter for bot evasion.** Source: ADR-0003 — detection is
*"Addressed by authenticity, not detector-evasion."* Compliant alternative: the existing
per-ATS "one at a time + daily cap + press gap" pacing, kept for politeness, not disguise.

**CAPTCHA solving / solver services / solver bus.** Source: ADR-0010 item 5 — *"CAPTCHAs, SMS
and phone checks are still never automated. They become a one-click handoff (ADR-0003
unchanged)."* Also NS-121 — *"Never log or save a verification code or puzzle image."*
Compliant alternative: the live Ashby/Lever in-session human handoff (ADR-0061) and the
account-wall `captcha|mfa|login` handoff; puzzle images stay in memory, never persisted.

**Automatic extraction of verification codes / magic links to clear gates.** Source:
`link-safety.ts` — *"A link from an email is untrusted text: it is opened only when it points
at a host the window allows."* Compliant alternative: the Verification Catcher opens a
session-bound, allowlisted, single-use window with a full redirect-chain check; off-allowlist
or redirected links become `needs_human`.

**Automatic account creation on employer portals (as zero-touch).** Source: ADR-0039 — *"A
package with `create` never goes by policy ... Paul taps once per new employer."* Also
requirements 15 — *"Require individual review for packages that create an account or accept
terms."* Compliant alternative: auto-create is supported but only under one human approval per
new employer; `new_account` policy block stays; only required terms boxes are ticked
(`decideConsent`/`recordConsent`), marketing never.

**Following URLs from email / background LinkedIn loading.** Source: AGENTS.md LinkedIn rules
(ADR-0063/0069/0070, NS-476) — *"Never follow a URL from email. Nothing loads LinkedIn in the
background."* Compliant alternative: Save-this-job reads only the open tab after the click;
magic links go through the allowlist check only.

**Submission without the Approval Gate (the "zero-touch" framing itself).** Source: AGENTS.md
/ ADR-0002 — *"Anything that submits a form ... goes through the Approval Gate. Gateways refuse
calls without an `approvalId` or `policyDecisionId`. Agents propose and never hold outbound
credentials."* Compliant alternative: the saga waits on the Gate's approval signal;
"zero-touch" is realised only by auto-approve policies under Paul's control (the "Your profile
only" rule, ADR-0050, ≤25/day). Any widening is an ADR + Gate change.

**Network-2xx as a submission-proof lock.** Source: NS-436 / ADR-0059 — *"Never infer
submission from a network success."* Compliant alternative: DOM confirmation and/or the T+15m
email receipt; 2xx is telemetry, never evidence.

**Model-driven (Set-of-Mark vision) actions.** Source: AGENTS.md / NFR-SEC-004 — *"Untrusted text is data
... agents that read them have no side-effect tools."* Compliant alternative: plain-code
locating from recorded shapes; a model may at most propose menu indexes that code re-checks
(form-map), never drive the browser; screenshots are never sent to a model.

**10-tier self-healing / SkillWeaver learned locator graph.** Source: `.claude/rules/gateways.md`
— *"change `WORKDAY_MARKERS` only with a new recording, never from a live site's guess ... Never
loosen these to match an option by containment or to guess an unmarked input."* Compliant
alternative: deterministic resolution with "exactly one match" and per-site recorded shapes;
reuse via the shared recorded-shape widget library, not a learned graph.

**New dependencies for any of the above** (stealth engines, solvers, vision, HAR tooling).
Source: ADR-0016 item 6 — *"An ADR an agent accepts can't amend or supersede ADR-0002, 0003,
0004, 0010, 0014, 0015 or this one, the product rules or the model choice."* These need Paul's
own decision; agents can neither add them nor write an ADR to allow them.

---

## 6. Unknowns and decisions for Paul

Listed, not guessed. Each needs Paul's word before any Step-2 spec.

1. **Engine vs. build-on. — RESOLVED (Paul, 2026-12-19): build on, do not replace.** All VECTRA
   plane-1 behaviours are built *inside* the existing Temporal + `transitionApplication` engine;
   nothing replaces them, consistent with ADR-0001 and ADR-0012. Any future proposal to replace
   the engine would need its own new ADR and Paul's word; it is not in this plan.
2. **Zero-touch scope.** Expand autonomy past the "Your profile only" rule (ADR-0050,
   ≤25/day)? This is a Gate/ADR decision, not an engine setting.
3. **A `verifying` status.** Add a distinct application status for the T+15m receipt, or keep
   `submitted → confirmed` via mail-status? A new status touches the CHECK constraint,
   `ALLOWED_MOVES` and the web parity copy.
4. **Lock 3 source.** Should the post-submit email-receipt check reuse the existing read-only
   Gmail grant + catcher (read-only), and how long does an application stay
   "sending/unconfirmed" before becoming `needs_human` rather than `submitted`?
5. **Store vs. derive telemetry.** A stored `telemetry_runs` snapshot table (migration lane,
   append-only, PII-free) or derive the SLIs on read like the funnel metrics (preferred)?
6. **Metric definitions.** Exact definitions and key space for verified-submit,
   silent-failure, field-fill-accuracy and autonomous-completion — given labels/values are PII
   that cannot enter append-only tables, spans or logs (counts/codes only).
7. **Evidence-bundle retention.** How long are PII-scrubbed evidence bundles kept, and who may
   export them (OBV-010)?
8. **"Entailment gate" meaning.** If it means an LLM judging eligibility, it conflicts with
   "provenance validation is plain code with no LLM in the path" (ADR-0004) and must be
   redesigned as deterministic, able only to route to Paul — never to send.
9. **Ineligibility abort.** Does Paul want any auto-skip of an application the engine judges
   him ineligible for? Northstar never infers eligibility today; this may stay a
   reason-to-ask-Paul.
10. **Universal pacing lanes.** Does a "universal" engine need per-host pacing lanes, and does
    that stay within APPLY-007 caps (an `ApplyLimits` value may not exceed the defaults)?
11. **OBV-004/006/008 scope now.** Add the OTel Meter + Grafana dashboards-as-code
    (`ops/grafana`) + synthetic probes now? `ops/` is a reserved folder — its ticket needs
    Paul.
12. **New ADRs required.** Every compliant slice in section 4 needs its own ADR since none may
    amend the locked ADR-0002/0003/0004/0010. None of these can be agent-accepted (ADR-0016
    item 6).

### Audit gaps marked unknown

- The VECTRA brief gives **no explicit plane-1 state list**; the mapping onto Northstar's 14
  statuses (queued → awaiting_approval → submitting → submitted → confirmed, with needs_human)
  is inferred and needs Paul's confirmation (see decision 3).
- VECTRA's **"human-like jitter"** has two opposite readings (polite pacing vs. bot evasion);
  resolved here as OOS for the evasion reading, pacing for the other, pending Paul (decision
  10 / section 5).
- Whether VECTRA's **triple-lock** is willing to drop the network-2xx leg is assumed yes
  (compliant), but is formally an open question (decision 4).
- `specs/vectra-architecture.md` did not exist before this audit; this is written against the
  brief text and the six repo audits only, not against a prior VECTRA spec.
