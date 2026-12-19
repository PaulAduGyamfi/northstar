# NS-551: Autonomous receipt-verified apply (phased, canary-gated rollout)

> **DESIGN SUPERSEDED (2026-12-19). Read the as-built design on branch `ns-552`, not the ADR
> details below.** Reading the code showed the premise here was wrong: the profile rule already
> auto-sends profile-only packages to the receipt-backed sites (`agent:profile-send` on by default),
> so **ADR-0092 is dropped** (it would have duplicated the existing policy) and **ADR-0090's "the
> freeze routes everything to the Copilot" premise is wrong** (Ashby and Lever already pass
> `headlessSendSite`). The replacement is **ADR-0093** (amends ADR-0050): the profile rule sends
> unattended **only on sites Paul admits**, via per-site opt-in switches `agent:profile-send.<site>`
> where **no row = off**, re-checked at the Gate, by a trigger, and at the gateway before the claim.
> Net effect: after NS-552 the rule auto-approves **nothing** until Paul turns a specific site on —
> safer than today's on-by-default. The cap (ADR-0091) and the breaker stay separate slices. This
> planning doc is kept for history; the authoritative spec/ADR live on `ns-552` (Slice 1 / ADR-0093)
> and `ns-564` (Slice 2 cap / **ADR-0095**, which supersedes this branch's dropped ADR-0091 — the
> cap lives at the Gate as a per-site count of today's profile-only decisions, no migration).

Status: draft (planning only — no code, nothing auto-sends until Paul accepts the ADRs below AND a
canary passes)
Tracker: #1405
Requirements: APPLY-003, APPLY-004, APPLY-007, RES-006, RES-008, OBS-001, OBV-001, NFR-SEC-004
Rules that apply: ADR-0002, ADR-0003, ADR-0004, ADR-0050, ADR-0078, and the new/amending ADRs
drafted for this ticket (ADR-0090 amends ADR-0078; ADR-0091 amends ADR-0050; ADR-0092 is a new
auto-approval policy). Also `.claude/rules/gateways.md`, `.claude/rules/ticket-rules.md`,
`docs/adr/0016-autonomous-ticket-agents.md`. Prerequisite: NS-549 (two-signal proof verdict,
ADR-0088 — **not yet on this branch or main**).

---

## Section 1 — Goal and honest scope

### Goal
Let Northstar apply to a newly posted job and record it as **submitted/applied only when the
receipt proves it**, without Paul tapping each package — on a tightly bounded set of sites, one at
a time, behind a canary, and only after Paul accepts the ADRs below. This is throughput through
*more real, provable submissions*, never through getting past a defense.

### Honest scope (what this ticket does and does not promise)
- **Sites:** the no-gate deterministic/general-filler sites only — **Greenhouse, hosted Lever
  (`jobs.lever.co`), and Ashby (`jobs.ashbyhq.com`)**. These are the three that already send
  headless under the ADR-0078 freeze. No new site type (Workday/Oracle account flows, SmartRecruiters)
  is in scope; SmartRecruiters stays out (DataDome bot check, no evasion — `smartrecruiters.ts`,
  ADR-0078 item 1).
- **No-gate only:** a posting that needs a CAPTCHA, a login, an account step or an emailed code is
  **excluded up front** and routed to the extension Copilot as today (`copilotUrlOf`/`copilotFillAt`,
  `packages/domain/src/preparable.ts`). On any challenge at run time the send **stops and hands off
  to Paul** — never an auto-OTP, never an auto-account-creation (ADR-0003; AGENTS.md live-handoff
  rule, NS-121/NS-436/NS-533).
- **Receipt-verified only:** "submitted"/"applied" is recorded only from an on-page confirmation
  (`isAshbyConfirmation`, `isGenericConfirmation`) **or** a mail-confirmed receipt
  (`clearHandoffByMail` + `handoffMailProof`/`mail_receipt_check`, migration 0162/0179), **never**
  from a network 2xx and never because a field was marked valid/invalid (NS-436/NS-529).
- **The confirmation email is the employer's to send.** The mail-confirmed leg only fires if the
  employer actually sends a company-domain confirmation or a tagged receipt that passes the
  independent `mail_receipt_check`. Where no on-page receipt and no mail receipt arrive, the run
  ends as a `needs_human` handoff, as today — autonomy does not manufacture a receipt.
- **Honesty floor is untouched.** Only **"Your profile only"** packages (ADR-0050) are candidates:
  every value is something Paul already stored or approved; drafted answers, drafted letters,
  reworded resumes, rule-banked answers and account/Oracle/terms keep needing his one click.
  Provenance validation (ADR-0004) runs on every package regardless. This ticket does **not** widen
  "own profile only"; the tradeoffs analysis puts that boundary off the table
  (`specs/autonomy-tradeoffs.md`, §1 and §4).
- **The Approval Gate is kept, not removed.** "Auto-approve" means a **recorded policy decision**
  (`policyDecisionId`) the gateway verifies with `verifyApproval`, plus an idempotency key — exactly
  ADR-0002 item 3. Nothing acquires a side-effect capability outside `packages/gateways`.

### What already exists (so the plan only adds what is missing)
From the audits (`packages/gateways/src/apply/*`, `packages/db/src/*`):
- Full fill+submit for Greenhouse (deterministic adapter), Ashby and hosted Lever (general filler).
- A recorded, strict on-page receipt for Ashby (`ashby-confirmation.ts`) and hosted Lever
  (`generic-confirmation.ts`, `LEVER_RECEIPT`).
- A second, independent proof leg: the mail-confirmed handoff (`packages/db/src/handoff-mail-write.ts`,
  `packages/db/src/mail-receipt-write.ts`).
- The single send-freeze gate `headlessSendSite` with `preparable-boundary.test.ts` so the freeze
  cannot be lifted at runtime.
- A recorded auto-approval policy path end to end: `evaluateProfileRule`
  (`packages/domain/src/approval.ts`) → `decided_by='policy'` decision (`approval-write.ts`) →
  `verifyApproval` → re-checked in `submitGeneric`/`submit.ts` (`submittedVia='auto'`).
- Fail-small machinery: `auto_apply` + `adapter:<ats>` kill switches and `ats:<ats>` /
  `ats:generic:<host-hash>` breakers (`guard.ts`, `kill-switch-write.ts`, `resilience-schema.ts`);
  one-in-progress-per-ATS, 90s gap, 25/day cap, requisition dedupe, one idempotency key per
  submission (`apply-write.ts`, `apply-config.ts`).
- The NS-416 live auto-approval undo surface, **confirmed shipped**: `readUndoableAutoApprovals`
  (`auto-approved-read.ts`), the `GET /approvals/auto-approved` endpoint (`apps/api/src/approvals.ts`,
  backed by the `autoApproved` port in `approval-ports.ts`), the Activity
  countdown (`apps/web/src/auto-approved.ts`).
- The read-only Status mirror of every hold/skip reason (`auto-submit-blocker-read.ts`).

### What is missing (and so is in this plan)
- **The two-signal proof verdict (NS-549 / ADR-0088) is not on this branch or main.** It is the
  mechanism that combines and records the on-page receipt + mail-confirmed receipt into one verdict,
  and it is a **hard prerequisite** (Section 3, slice 0).
- **A recorded Greenhouse confirmation page.** Greenhouse's `isConfirmation` markers are hand-written
  (`adapters/greenhouse.ts` lines 7–8, 22–24: "recording a confirmation page needs a submission,
  #794 item 8"). Greenhouse can be proven today only by the mail leg; its on-page marker must be
  recorded before it is trusted for unattended on-page confirmation.
- **A per-site/per-ATS tiered daily counter.** `claimSubmission`'s cap is global today
  (`apply-write.ts`); only gap/busy are per-ATS. A canary cap of 1–2 for one site needs a new
  per-dependency, `candidate_id`-scoped counter plus a down-only per-site field in `apply-config.ts`.
- **A per-site auto-send breaker fed by verified-submit telemetry** (NS-546) that auto-pauses a bad
  batch before it grows.
- **The tightened deterministic Lever marker.** `adapters/lever.ts` `isConfirmation` matches on
  words alone and must be tightened before any *deterministic* Lever send (today only the strict
  general-filler `LEVER_RECEIPT` is relied on).

---

## Send mechanism, per ATS (direct API vs browser fill)

Paul's question: aren't application forms just form data POSTed to an API — so couldn't Northstar
build the payload and POST it directly instead of driving a browser to fill the rendered form?
Sometimes yes, and where it is clean it is **more robust and cheaper** than browser filling (no
Chromium, no DOM drift, no proxy). But it is honest only where the apply surface is **public and
documented** and the payload can be built **deterministically** from a **fetchable question
schema** — not where it means blindly replaying a **private internal endpoint** or supplying a
token a browser script earns. Audited against the code (read-only), the three ATSes differ sharply.

What the code shows today: every send runs through the browser `FormDriver`/`GenericFormDriver`
(`fillAndSubmit`) — Greenhouse via the deterministic adapter, hosted Lever and Ashby via the
general filler. On the **sourcing** side Northstar already calls each ATS's **public read API**
(`packages/sources/src/ats/{greenhouse,lever,ashby}.ts`), but only Greenhouse has a **question-schema**
endpoint wired up (`readGreenhouseForm`, `greenhouse-form.ts`, `?questions=true` = "the same JSON
its hosted application form is built from", NS-227/APPLY-001). There is **no `readLeverForm` or
`readAshbyForm`** anywhere in `packages/sources`, and **no apply-side POST** anywhere in
`packages/gateways/src/apply` — the only POSTs are the ones the ATS's own client script fires from
inside the driven page (e.g. the Ashby driver test observes `fetch(<submit path>, {method:"POST"})`).

| ATS | Current mechanism (code) | Recommended send | Why | What the slice must verify first |
|---|---|---|---|---|
| **Greenhouse** | Browser fill of the rendered DOM form (`adapters/greenhouse.ts` + `FormDriver`); hand-written `/confirmation` + "thank you for applying" marker | **Direct API POST** (best first direct-API candidate) | It is the **only** ATS whose question schema Northstar already fetches from a **documented public job-board API** (`boards-api.greenhouse.io`, `?questions=true` — the exact JSON the hosted form is built from). The payload can be built deterministically from that schema; a token-free POST removes the whole browser/DOM-drift surface. | The **apply-submit endpoint, its field encoding, the resume-upload call, and whether a GET-first form/authenticity (CSRF) token or a per-board reCAPTCHA is required are NOT in the repo** — only the read side is. The slice must confirm all of these against Greenhouse's current public apply surface before relying on them; a board that requires a CAPTCHA/token the browser earns is ineligible → stop and hand off. Greenhouse still needs its **recorded confirmation page** (Slice 5) regardless of send mechanism. |
| **hosted Lever** (`jobs.lever.co`) | Browser fill via general filler; the **site's own script** fires the form POST once the **invisible hCaptcha** answers (NS-467, NS-529, NS-533); strict `LEVER_RECEIPT` on-page receipt | **Browser fill** | The hosted submission is gated by an invisible hCaptcha whose token is produced by the site's own client script (the guard even lets hCaptcha's service through, NS-480). A direct POST would have to supply that token = CAPTCHA handling = **no-evasion STOP**. There is **no fetchable question schema** in the repo and the apply endpoint is a **private internal** one, not a documented public apply surface. | That the invisible-hCaptcha dependency still holds (it may change). Do **not** attempt to discover or replay the internal apply endpoint. Keep the tightened deterministic marker work (Slice 6) as the gate for any deterministic Lever send. |
| **Ashby** (`jobs.ashbyhq.com`) | Browser fill via general filler; the site's client script POSTs to its internal API; **gold-standard recorded** `isAshbyConfirmation` on-page receipt | **Browser fill** | Ashby's **public posting API returns postings, not the application form** — the form schema is **DOM-only** (read via `collectAshbyPage`), so the payload cannot be built deterministically from a fetchable schema. The apply POST goes to a **private internal** endpoint issued by Ashby's own client, and the page may carry a Turnstile/challenge. Browser fill is also where Ashby already has the strongest proven receipt. | That the posting API still exposes no documented public apply/schema surface (as the code implies). Do **not** blindly replay the internal submit endpoint. Ashby remains the first *browser-send* canary (Slice 3) because its recorded receipt is the strictest. |

**Hard rules that hold for BOTH mechanisms (a direct POST is never a shortcut past any guard).** A
direct API POST is still an outbound send through the Apply Gateway: it carries a verified
`policyDecisionId` (ADR-0002 item 3, ADR-0092) and goes nowhere without it. Provenance validation
(ADR-0004) still runs on every answer in the payload, and only a **"Your profile only"** package
(ADR-0050) is a candidate. **"Submitted"/"applied" is NEVER claimed from a network 2xx** — only the
NS-549 two-signal verdict (a strict recorded on-page confirmation **or** the independent
mail-confirmed receipt) finishes a run confirmed (NS-436/NS-529); a 2xx with no receipt ends as a
`needs_human` handoff, never a fabricated receipt. Every send carries the one idempotency key
(`application:<id>:submit`) so a retry never double-submits (RES-006), and no-blind-retry holds
(NS-446/452/453). If the apply surface requires a CAPTCHA/Turnstile/hCaptcha token, a login, or an
account-creation step, the run **stops and hands off** — Northstar never solves or earns the token
(ADR-0003, no evasion). Using a **documented/public** apply surface is the clean path (Greenhouse's
job-board API is public/documented; its *submit* endpoint must still be verified); **replaying a
private internal endpoint is not** the clean path (Lever and Ashby both submit through private
internal endpoints today), which is why those two stay on browser fill.

---

## Section 2 — The three relaxations, each its own amending ADR (drafts in this PR)

Each relaxation is drafted as a separate ADR file, **Status: Proposed**, and **each one needs
Paul's acceptance and can never be agent-accepted** (ADR-0016 item 6: an ADR an agent accepts can't
amend or supersede the product rules or the approval model). Nothing in this ticket relaxes a guard
until the matching ADR is Accepted by Paul.

- **(a) ADR-0090 — amends ADR-0078.** Per-site headless auto-send behind a **verified confirmation
  receipt**, one site at a time. Each admitted site needs a recorded real confirmation page and a
  receipt check as strict as `isAshbyConfirmation`/`isGenericConfirmation`, added by extending the
  single gate `headlessSendSite` (`packages/domain/src/preparable.ts`) and keeping
  `preparable-boundary.test.ts`. Greenhouse's hand-written marker must be re-recorded before its
  on-page receipt is trusted.
- **(b) ADR-0091 — amends ADR-0050.** A **configurable, per-site tiered daily cap within APPLY-007**,
  added as a new **down-only** field in `apply-config.ts` and a new `candidate_id`-scoped per-ATS/
  per-host counter in `claimSubmission` (`apply-write.ts`). It keeps the global ceiling and keeps
  every "Your profile only" floor (drafted content still waits for Paul). It does **not** delete the
  NS-143 global invariant; the tiered cap sits *under* it.
- **(c) ADR-0092 — new ADR.** A **recorded auto-approval policy** (`policyDecisionId`) for an
  autonomous receipt-verified send: it approves a send only for a **profile-only** package
  (ADR-0050 honesty floor + ADR-0004 provenance intact) on a site **admitted by ADR-0090**, within
  the **ADR-0091 per-site cap**, with the **NS-416 undo window**, the **`auto_apply` kill switch**
  and a **per-site breaker** that reads the NS-549 two-signal verdict / NS-546 verified-submit
  telemetry and auto-pauses a bad batch. The ADR states plainly: **the Gate stays** — the policy is
  a recorded decision `verifyApproval` checks, not a bypass (ADR-0002 item 3).

---

## Section 3 — Build slices, in dependency order

Each slice is ticket-sized and filed as an `agent-filed` follow-up with `Parent: #1405` (NS-551),
numbered at filing time (highest NS on Paul's issues + 1). Each names its ADR and **stops for Paul**
where marked. Migrations go through the single-agent migration lane, one at a time (db rules,
ADR-0016). Diffs over ~300 lines or any file outside the slice's plan are "decide and record"
(ADR-0016 item 4).

**Slice 0 (prerequisite, NOT this ticket's code): NS-549 two-signal proof verdict (ADR-0088).**
Must land first. It records the single verdict combining the on-page receipt and the mail-confirmed
receipt. No autonomous-send slice below starts until NS-549 is merged and ADR-0088 is on main.
*Stops for Paul:* this ticket does not build NS-549; it depends on it.

**Slice 1 — the recorded auto-approval policy path (ADR-0092).**
Add the new policy kind: a pure evaluator beside `evaluateProfileRule` in
`packages/domain/src/approval.ts`; its decision filed as `decided_by='policy'` in
`packages/db/src/approval-write.ts`; re-checked at act-time in
`packages/gateways/src/apply/generic.ts` and `packages/gateways/src/apply/submit.ts` (as the
profile-only re-check is today). The policy approves only profile-only packages on an admitted site;
provenance (ADR-0004) and the DB re-check trigger (pattern of `approval_policy_profile_check`,
held equal to the Gate's code by `packages/db/src/profile-rule-sql.test.ts`) stay in the path. Every table/query `candidate_id`-scoped.
*Stops for Paul:* ADR-0092 acceptance; the new approval kind is a schema change (migration lane).

**Slice 2 — per-site tiered cap (ADR-0091).**
Add a down-only per-site field in `packages/db/src/apply-config.ts` and a `candidate_id`-scoped
per-ATS/per-host 24h counter in `claimSubmission` (`packages/db/src/apply-write.ts`) alongside the
existing global cap, counting only `countsForPacing` rows. Mirror the new hold reason in
`packages/db/src/auto-submit-blocker-read.ts` so Status does not under-report. Keep the global
ceiling and NS-143 invariant. *Stops for Paul:* ADR-0091 acceptance; schema change (migration lane);
the explicit cap number is Paul's (Section 5).

**Slice 3 — admit ONE site behind a recorded receipt + a canary cap (ADR-0090 + ADR-0092).**
Pick the site with the **most reliable recorded receipt** — **Ashby** (`ashby-confirmation.ts` is
the gold-standard strict receipt from the page Paul sent 2026-12-10). Add Ashby to the ADR-0092
autonomous policy's admitted set behind `headlessSendSite` (unchanged gate), at a **canary cap of
1–2/day** via the Slice-2 per-site field, with the full NS-416 undo window. No marker is loosened.
*Stops for Paul:* ADR-0090 + ADR-0092 acceptance **and** the explicit canary go-ahead and cap number.

**Slice 4 — the per-site auto-send breaker tied to verified-submit telemetry (ADR-0092).**
Add a per-site breaker (name under `SUBSYSTEM_PATTERN`, e.g. `adapter:<site>` or `agent:<canary>`,
`packages/db/src/resilience-schema.ts`) wired into `admit()` (`packages/gateways/src/apply/guard.ts`)
that reads the **NS-546 silent-failure / verified-submit telemetry** and the NS-549 verdict and
**auto-pauses the canary when a batch's verified-submit rate drops** — so a bad batch halts before
it grows, not after. A throwing check fails safe (held back). *Stops for Paul:* the breaker
thresholds are Paul's to confirm (Section 4).

**Slice 5 — record a real Greenhouse confirmation page, then admit Greenhouse (ADR-0090).**
Re-record Greenhouse's confirmation page from a real submission (#794 item 8), replace the
hand-written marker in `packages/gateways/src/apply/adapters/greenhouse.ts` with a URL+visible-words
check as strict as Ashby's, then admit Greenhouse to the ADR-0092 policy at a canary cap.
*Stops for Paul:* ADR-0090 amendment naming Greenhouse; the recording needs a real submission (work
only Paul can do, ADR-0016 item 8) → a `needs:paul` issue for the recording step.

**Slice 6 — tighten the deterministic Lever marker, then admit hosted Lever (ADR-0090).**
Tighten `adapters/lever.ts` `isConfirmation` (today words-alone) to URL+visible-words before any
deterministic Lever send; admit hosted Lever to the policy at a canary cap, widening one site at a
time only after the prior site's canary has run clean. *Stops for Paul:* ADR-0090 amendment naming
Lever; canary go-ahead.

Widening to the second and third sites happens **one at a time**, each after its own clean canary
window and each a separate `agent-filed` follow-up.

---

## Section 4 — Safety and rollback

Every mechanism below already exists unless marked NEW (built in a slice above). Nothing new weakens
an existing guard.

- **Immediate stop — the `auto_apply` kill switch** (`packages/db/src/kill-switch-write.ts`,
  checked in `admit()` before every claim, `packages/gateways/src/apply/guard.ts`). Flipping it off
  stops all new autonomous sends. **In-flight caveat (design decision to record):** `auto_apply`
  gates the *next* claim; a press already running in the browser is bounded by the claim lease
  (`CLAIM_STALE_AFTER_MS`, 15 min → `outcome_unknown`, never retried) and the 2-minute undo window,
  not by the switch. RES-008's "≤10s stop" is satisfied at the loop level (no new claims); the
  in-flight press must be documented as finishing to receipt/handoff. *Open decision 4 (Section 6).*
- **The 2-minute undo window** is enforced inside `verifyApproval` (`UndoWindowOpen`,
  `packages/db/src/approval-write.ts`): the gateway literally cannot send inside the window. The
  NS-416 live undo surface (`auto-approved-read.ts`, `GET /approvals/auto-approved`,
  `apps/web/src/auto-approved.ts`) lets Paul cancel a queued auto-send.
- **The built-in-rule switch `agent:profile-send`** pauses the honesty-floor rule; the new ADR-0092
  policy gets its own pausable switch so the canary can be stopped without touching the rest.
- **Per-site breaker (NEW, Slice 4)** tied to NS-546 verified-submit telemetry + the NS-549 verdict:
  it auto-pauses an admitted site when a batch's verified-submit rate falls below a Paul-set
  threshold (e.g. N consecutive unverified or a rate floor over a window). A throwing check holds the
  submission back (fail safe — `guard.ts`). Exact thresholds are Paul's (Section 6, decision 5).
- **Per-site tiered cap (NEW, Slice 2)** bounds each employer-ATS footprint; the global cap and the
  NS-143 ceiling still bind above it.
- **Pacing stays:** one-in-progress-per-ATS (`AtsBusy`), 90s per-ATS gap (`Paced`), requisition
  dedupe (`DuplicateRequisition`), one idempotency key per submission
  (`application:<id>:submit`) — all under a per-candidate row lock (`apply-write.ts`). RES-006:
  retries never double-submit.
- **How a bad batch is detected before it grows:** the "Application sent" push fires per send, the
  Status mirror (`auto-submit-blocker-read.ts`) shows every hold/skip reason, and the Slice-4 breaker
  auto-pauses on a drop in verified-submit rate. A NEW "auto-approvals approaching cap" alert
  (recommended in `specs/autonomy-tradeoffs.md` §2) precedes any cap raise so a runaway day is
  visible immediately.
- **Rollback:** any slice is reversible by flipping its switch or breaker (held back, nothing
  claimed) and, for a lasting stop, re-freezing the site in `headlessSendSite` and reverting the
  ADR-0090 amendment. No migration is destructive; the per-site counter and breaker rows are
  `candidate_id`-scoped and append-only/state-table per existing patterns.

---

## Section 5 — What stays out, and what still needs Paul

### Stays out regardless (the no-evasion line — `specs/autonomy-tradeoffs.md` §4, ADR-0003, AGENTS.md)
- No CAPTCHA solving services. No stealth plugins. No fingerprint spoofing.
- No residential/proxy rotation to beat rate limits.
- No automatic OTP / code / account handling to pass a challenge; nothing is logged or saved for a
  code or puzzle image.
- No scheduled crawling of sites whose terms forbid it; nothing loads LinkedIn in the background
  (NS-476).
- Never infer submission from a network 2xx; the receipt checks stay the authority (NS-436).
- A bot-check site is ineligible, not worked around (SmartRecruiters stays frozen).
- No widening of "own profile only" to drafted answers, letters or reworded resumes — that is the
  no-fabrication / approval-is-architecture line, not a throughput knob.
- Every outbound send still carries a verified `approvalId`/`policyDecisionId` and an idempotency
  key through the Apply Gateway.

### Still needs Paul
- **Acceptance of all three ADRs** (ADR-0090, ADR-0091, ADR-0092) — each can never be
  agent-accepted.
- **The explicit per-site cap number** and whether he accepts a tiered cap (Option C over B in the
  tradeoffs doc).
- **The canary go-ahead** for the first site, at cap 1 or 2.
- **The breaker thresholds** (what verified-submit drop auto-pauses a site).
- **The real Greenhouse confirmation recording** (needs a live submission — work only Paul can do).
- **Which no-gate site is the first canary** (needs per-site `apply_by_hand` volume Paul can see).

---

## Section 6 — Open decisions for Paul (numbered)

**RESOLVED (Paul, 2026-12-19): all taken as recommended.**
1. First canary = **Ashby, cap 2/day**.
2. ADR-0091 = **per-site tiered (Option C)**, global 25 ceiling kept; an admitted site **starts at 5/day** and is raised only as its verified-submit rate proves out.
3. Counter keys on the **ATS** (`ats:<ats>`) for Greenhouse/Lever/Ashby; host-level only for the generic filler, so counting and the breaker act on the same unit.
4. On a kill-switch flip, a **single already-started press finishes** to its receipt/handoff; the switch stops all **new** sends (RES-008 "≤10s" = no new sends within 10s). No mid-press abort (it would create an ambiguous submission, forbidden by no-blind-retry).
5. Breaker **auto-pauses a site after 2 consecutive unverified sends**.
6. Resolved by NS-549 merging (agents read the merged two-signal verdict).
7. Inbox/funnel scaling: non-issue at canary volume; revisit before widening.
8. **Add the "approaching cap" alert before any cap raise.**

The original open-question text is kept below for context.

1. **First canary site and cap.** Ashby has the most reliable recorded receipt today; Greenhouse
   lacks a recorded on-page page. Start with Ashby at cap 1–2? Or a different site, given per-site
   `apply_by_hand` volume (not visible to this read-only planning)?
2. **Tiered vs flat cap (ADR-0091).** Confirm Option C (per-site/per-ATS tiered, recommended) over
   Option B (flat raise), keeping the global ceiling and the NS-143 invariant. What explicit per-site
   number?
3. **Counter granularity.** Should the per-site cap key on the ATS (`ats:<ats>`) or the apply host
   (`ats:generic:<host-hash>`)? Greenhouse/Lever are ATS-level; the generic breaker is per-host — a
   mismatch would split counting from breaking.
4. **In-flight behavior on kill-switch flip.** Let an already-claimed press finish to receipt/handoff
   (current behavior, bounded by claim lease + undo window), or add a cooperative abort before the
   press? This decides whether RES-008's "≤10s" holds for the single in-flight send.
5. **Breaker thresholds.** What verified-submit drop (consecutive unverified count, or a rate floor
   over a window) should auto-pause an admitted site?
6. **Where the NS-549 two-signal verdict plugs in.** At `drive()`/`driveGeneric()`'s confirmed-vs-
   handoff decision, at `clearHandoffByMail`, or a new combining layer? Must be read from ADR-0088
   before Slice 1 starts (the file is not on this branch).
7. **Does the inbox/funnel classification pipeline scale** to the extra employer replies a higher
   verified-send rate generates (the mail-confirm leg depends on it)?
8. **Observability alert.** Add the "auto-approvals approaching cap" alert before any cap raise —
   confirm.

---

## Acceptance criteria (checkable per slice; the ticket is not "done" until all pass)
- [ ] NS-549 (ADR-0088) is merged to main before any autonomous-send slice is built.
- [ ] All three ADRs are drafted **Status: Proposed** and say they need Paul's acceptance; no guard
      is relaxed in code until the matching ADR is Accepted by Paul.
- [ ] `headlessSendSite` remains the single gate; `preparable-boundary.test.ts` still passes and no
      product code names `liftHeadlessFreezeForTests`.
- [ ] A test fails if any package that is not profile-only (drafted answer/letter, reworded resume,
      account/Oracle part) is auto-sent by the ADR-0092 policy.
- [ ] A test fails if "submitted"/"confirmed" is recorded from a network 2xx or `form_posted`
      alone (NS-436/NS-529); only `isAshbyConfirmation`/`isGenericConfirmation` or the
      mail-confirmed verdict finishes a run confirmed.
- [ ] The per-site cap counter and the per-site breaker reason are `candidate_id`-scoped and mirrored
      in `auto-submit-blocker-read.ts` (Status reports them).
- [ ] The per-site cap can only lower below the global ceiling; `checkApplyLimits` re-validates and a
      forged `ApplyLimits` throws; the NS-143 invariant holds.
- [ ] Flipping `auto_apply` (and the ADR-0092 policy switch) stops new autonomous claims; the Slice-4
      breaker auto-pauses an admitted site on a verified-submit drop.
- [ ] A new autonomous send on a site admits only when that site has a recorded confirmation page and
      a receipt check as strict as `isAshbyConfirmation` (Greenhouse's hand-written marker re-recorded
      before admission).

## Failure modes (per dependency)
- **Browser / general filler slow or crashes:** one timeout counts against the `ats:*` breaker; a
  served page is "working"; a crash is not reported. A stale claim becomes `outcome_unknown` via the
  sweep and is never retried (NS-446/452/453). Paul sees a `needs_human` item.
- **No receipt (no on-page confirmation, no mail receipt):** run ends `needs_human`
  (`no_confirmation`/`unconfirmed`), never auto-reported as submitted. The employer may simply not
  send a confirmation email — autonomy does not fabricate one.
- **Challenge appears at run time:** stop and hand off (ADR-0003); no auto-OTP, no code/puzzle saved
  (NS-121). On timeout, check the handoff before any retry.
- **Mail leg mis-link:** `handoffMailProof`/`mail_receipt_check` link by the application's own
  tag/thread and require `received_at > max(pressed_at)`; a sender-only link or a pre-press email
  never clears a handoff (security-review note, must not be weakened).
- **ATS rate-limits / flags Paul:** the per-site tiered cap, 90s gap and one-in-progress pacing keep
  each employer footprint low; the breaker auto-pauses on repeated failure.

## Observability
- Every autonomous action emits a domain event and an OTel span (OBS-001, OBV-001); nothing personal
  in events/spans/logs (no code, link, email body, resume text).
- `submittedVia='auto'` records a policy auto-send vs Paul's `approved` (`submit.ts` line 223).
- New per-site cap hold reason and per-site breaker state surface in `auto-submit-blocker-read.ts`;
  the "Application sent" push fires per send; the NEW "approaching cap" alert precedes a raise.
- The Slice-4 breaker reads NS-546 verified-submit / silent-failure telemetry.

## Out of scope
- Any new site type (Workday/Oracle account flows, SmartRecruiters, iCIMS, career sites) — those stay
  on the extension Copilot (ADR-0078 item 2).
- Widening "own profile only" (drafted content stays behind Paul's click).
- Building NS-549 (ADR-0088) itself — a prerequisite, not this ticket.
- Any hosting/public-origin change; any new dependency (would need Paul + an ADR).
- A wide (non-canary) rollout: this ticket only reaches a canary on one site; widening is separate
  follow-ups, one site at a time.

## Open questions (inferred, not read)
- The exact shape and plug-in point of the NS-549 two-signal verdict (ADR-0088 is not on this branch;
  Section 6 decision 6). Slice 1 cannot be built until it is read.
- RES-008's measured "≤10s" switch-read latency vs the browser pool's ~30s `apply_browser` poll — the
  kill switch is synchronous at the claim, but an in-flight press is bounded by the claim lease, not
  the switch (Section 6 decision 4). Needs confirmation against the real switch-read path.
- Per-site `apply_by_hand` volume to set admission order (no DB/data access in planning).
