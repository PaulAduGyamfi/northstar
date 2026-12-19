# Autonomy throughput trade-offs: relaxing ADR-0050 (the cap) and ADR-0078 (the send freeze)

**Step-1 analysis only. Nothing here is decided.** Amending an accepted ADR needs Paul and a
new superseding/amending ADR; every change below is a Paul decision, not an agent one. This doc
recommends; it amends nothing.

## 1. Bottom line

Two levers actually raise autonomous submission throughput, and they are different in kind. The
**cap** (ADR-0050, ~25/day) bounds how many fully-Paul's-own packages auto-send without a click;
raising it is a configuration/number change that reuses every existing guard. The **send freeze**
(ADR-0078) bounds *which sites* can send headless at all; lifting it for one site is real
engineering — a recorded confirmation page plus a receipt check plus an ADR amendment. The
**no-evasion line sets the hard ceiling on both**: the only honest way to go faster is more real
submissions with provable receipts, so volume itself is the signal employers rate-limit, and any
site that answers headless Chromium with a bot check is simply ineligible — never worked around.
The widest multiplier (relaxing "own profile only" to auto-send drafted answers, letters or
reworded resumes) is **off the table**: that boundary is the no-fabrication / approval-is-
architecture line, not a throughput knob.

## 2. ADR-0050 — the daily cap and the "Your profile only" rule

### Current rule (verbatim)

> A built-in rule, "Your profile only". The Gate approves an application package by itself when
> every value it sends is something Paul already stored or approved. It decides this from storage
> (read as the package is filed, then decided in requestOnce's transaction), never from the
> producer's word.
> — `docs/adr/0050-send-applications-built-only-from-pauls-own-details.md`

> The rule's own daily limit is 25 (PROFILE_RULE_MAX_PER_DAY), counted with today's other package
> approvals by a policy.
> — `docs/adr/0050-send-applications-built-only-from-pauls-own-details.md`

> APPLY-007 | M | P1 | Human-paced execution. Submissions run at realistic pacing, one at a time
> per ATS domain, with daily caps (configurable; default 25/day) to protect the user's reputation
> and inboxes.
> — `docs/requirements/03-auto-apply.md`

### Where enforced

| Layer | Path | What it does |
|---|---|---|
| Pure decision | `packages/domain/src/approval.ts` | `evaluateProfileRule` fails `daily_limit` when `approvedToday >= PROFILE_RULE_MAX_PER_DAY` (25); defines `PROFILE_RULE_NAME`, `PROFILE_RULE_MAX_PER_DAY=25`, `PROFILE_SEND_SWITCH`. |
| Filing txn | `packages/db/src/approval-write.ts` | `requestOnce` applies the rule only for `application_package` with `profileOnly===true` and the switch on; counts `policyApprovalsToday` for the 25-cap. |
| Profile-only derivation | `packages/db/src/generic-package-approval.ts`, `packages/db/src/package-approval.ts` | `fromPaulsDetails` / `labelIsPauls` (generic/Ashby/Oracle) and `requestPackageApproval` (Greenhouse) derive the `profileOnly` fact by re-reading each field's label; the producer names nothing. |
| Pacing ceiling | `packages/db/src/apply-config.ts` | `DEFAULT_DAILY_CAP=25`; Zod `dailyCap` max 25; `loadApplyLimits` can only LOWER; `checkApplyLimits` re-validates at run time — the hard 25 ceiling lives here. |
| Claim | `packages/db/src/apply-write.ts` | `claimSubmission` enforces the rolling 24h cap (`DailyCapReached`), 90s per-ATS gap (`Paced`), one-in-progress per ATS (`AtsBusy`), dedupe + idempotency key under a per-candidate row lock. |
| Act | `packages/gateways/src/apply/generic.ts` | `submitGeneric` refuses (`PolicyNotAllowed`) unless `ruleName===PROFILE_RULE_NAME`, no account step, no Oracle part. |
| DB re-check | `packages/db/src/profile-rule.test.ts` (migration 0155 trigger `approval_policy_profile_check`) | The database re-checks the stored facts at commit; `profile-rule-sql.test.ts` pins SQL names equal to the domain constants. |

### What raising it enables

Changing `DEFAULT_DAILY_CAP` / `PROFILE_RULE_MAX_PER_DAY` and lifting the Zod `.max(25)` ceiling in
`apply-config.ts` is the direct throughput lever: more than 25 auto-submits in 24h without Paul
tapping each one. Per-site/per-ATS tiered caps could raise aggregate volume while holding each
employer's footprint low.

### Risks

- **ToS / reputation.** APPLY-007 exists "to protect the user's reputation and inboxes"; higher
  volume raises the chance an ATS flags Paul even with zero evasion.
- **Detection pressure without evasion.** Volume and cadence are themselves the signal; the honest
  way to go faster is more real submissions, which is what employers rate-limit.
- **Unseen mistakes at scale.** ADR-0050's open question already notes "a value Paul stored by
  mistake now goes out unseen." A higher cap multiplies that exposure.
- **Lock contention.** Idempotency still holds, but a higher cap means more concurrent runs
  contending the per-candidate row lock.
- **Inbox blowback.** 25 real submissions/day already generate 25 employer threads; a raise scales
  the inbox/funnel load.

### Required safeguards (existing mechanisms only)

- Keep `agent:profile-send` pausable and `auto_apply` as the immediate stop; confirm both still cut
  auto-send before raising anything.
- Confirm the live auto-approval undo surface (NS-416 `readUndoableAutoApprovals` / `GET
  /approvals/auto-approved` + Activity countdown) is actually shipped before a raise.
- Keep per-ATS/per-host breakers, the 90s gap and one-in-progress-per-ATS pacing — do not relax
  pacing to chase throughput; the per-employer footprint is the real detection risk.
- Any raise sets a NEW explicit ceiling in `apply-config.ts` (`checkApplyLimits`) AND amends
  APPLY-007 + ADR-0050 together — never leave code and requirement disagreeing (NS-143 pins the
  ceiling at 25 so config can only lower it).
- Keep the DB trigger `approval_policy_profile_check` and `profile-rule-sql.test.ts` in lockstep
  with the domain constants.
- Do NOT touch the honesty vetoes: `profileOnly` stays false for drafted answers, drafted letters,
  reworded resumes, rule-banked answers, account/Oracle/terms, and
  `declined_before`/`offered_by_hand`/`sent_back_by_you`.
- Add an alert when auto-approvals approach the cap; keep the "Application sent" push firing per
  send so a runaway day is visible immediately.

### Options

| Option | Change | Pros | Cons |
|---|---|---|---|
| **A. Keep 25/day, profile-only as-is** | No code change | Safest; honors APPLY-007 and the NS-143 ceiling; no ADR amendment; zero new exposure | No throughput gain; Paul still clicks every package with any drafted content |
| **B. Configurable N, flat cap** | Raise `DEFAULT_DAILY_CAP` / `PROFILE_RULE_MAX_PER_DAY` to a new explicit max, still read down-only; amend APPLY-007 + ADR-0050; keep profile-only, pacing, breakers, undo, switches | Simple lever Paul controls via one setting; reuses every guard; honesty boundary untouched | Deletes the deliberate "never exceed 25" invariant (NS-143); a flat raise loads any single ATS harder unless pacing tightens; risk scales with N |
| **C. Tiered per-site/per-ATS caps** | Add a per-host/per-ATS daily counter alongside the global cap in `claimSubmission`; global ceiling still enforced | Targets the actual risk (per-employer flagging); raises total volume without raising footprint at any one employer; aligns with per-ATS pacing + per-host breakers | Most complex: new counting path in `apply-write.ts` (likely a migration), new config, new tests; still raises Paul-name volume + inbox load; needs amendment |

**Recommendation.** Do not widen past "own profile only" (that is the no-fabrication line, not a
knob). For throughput the cap is the correct and safer lever. Default to **Option A**; if Paul
wants more volume, prefer **Option C** (tiered) over **Option B** (flat), because the real ToS/
detection risk is per-employer-ATS, and a per-site cap lifts aggregate throughput while keeping each
employer's footprint low — where a flat raise just scales the global number and quietly deletes the
NS-143 invariant. Any raise must be a synchronized change across `apply-config.ts`, `approval.ts`,
APPLY-007, ADR-0050 and the DB trigger/tests, keep every existing guard, and only proceed once the
NS-416 undo surface is confirmed shipped.

## 3. ADR-0078 — the headless-send freeze

### Current rule (verbatim)

> 1. Headless sending is frozen to Greenhouse, Ashby, Lever and SmartRecruiters (`headlessSendSite`,
> `packages/domain`). Today that is Greenhouse's adapter, Ashby's host and a hosted Lever posting;
> SmartRecruiters has no headless path and stays out of the queue until one with a receipt exists.
> — `docs/adr/0078-headless-sending-on-four-job-sites.md`

> 2. Every other site's job (Workday, Oracle, Workable, iCIMS, a company's own career site) goes to
> the extension Copilot ... A site whose terms forbid automated use gets no fill.
> — `docs/adr/0078-headless-sending-on-four-job-sites.md`

> Lifting the freeze for one site needs a recorded confirmation page and a receipt check, and an
> amendment to this ADR.
> — `docs/adr/0078-headless-sending-on-four-job-sites.md`

### Where enforced

| Layer | Path | What it does |
|---|---|---|
| Single gate | `packages/domain/src/preparable.ts` | `headlessSendSite(applyUrl)` returns true only for Ashby's host or a hosted Lever posting while frozen; `headlessFrozen=true`; everything else routes to the extension Copilot. |
| Act | `packages/gateways/src/apply/generic.ts` | `submitGeneric` calls `headlessSendSite` BEFORE approval verify, re-hash, closed-check, switches/breaker, or claim — returns `HostNotAllowed` with `northstar.apply.headless_frozen=true`; nothing is claimed. |
| Receipt (Ashby) | `packages/gateways/src/apply/ashby-confirmation.ts` | `isAshbyConfirmation`: still the approved path on `jobs.ashbyhq.com`, form + submit gone, "your application was successfully submitted" present in `visibleText` AND absent from `wordsBefore` the click. |
| Receipt (generic/Lever/Workday) | `packages/gateways/src/apply/generic-confirmation.ts` | `isGenericConfirmation` / `receiptWords`: `formGone`, new URL (posting-scoped), phrase after-not-before, rejects failure wording. |
| Receipt (adapters) | `greenhouse.ts`, `lever.ts`, `smartrecruiters.ts` | Deterministic-path checks; comments flag markers as hand-written ("needs a real recording"). SmartRecruiters has NO driver path (NS-142: DataDome bot check), so it stays out per ADR-0003. |
| Live handoff | `packages/gateways/src/apply/browser/launch.ts` | `LIVE_CHECKS`/`liveVerification`: only `jobs.ashbyhq.com` and `jobs.lever.co` let a signed-in person pass a challenge in-app; only the exact receipt excerpt is retained, screenshot suppressed. |
| Boundary test | `packages/domain/src/preparable-boundary.test.ts` | Asserts no product code calls `liftHeadlessFreezeForTests`, so the freeze can never be lifted at runtime by shipping code. |

### What lifting it enables

Per-site headless submission on one additional site at a time (e.g. a Workday application-only
flow, hosted Workable, Oracle code sign-in, a career-site shape) once that site has a recorded
confirmation page and a receipt check — reusing built-but-frozen Oracle/Workday/generic code and
removing Paul's hands from every non-Greenhouse/Ashby/Lever application.

### Risks

- **False "submitted".** A site without a provable recorded confirmation could record a submission
  that never reached the employer, or miss a real one — ADR-0078's whole premise ("can't send
  applications it can't prove were received").
- **Inferring success from a network response.** A success screen can render after a blocked POST
  (`northstar.apply.form_posted=false` is never itself a retry reason, NS-436/NS-529).
- **Bot defenses.** A new site may answer headless Chromium with a bot check; the hard line forbids
  evasion (ADR-0003), so such a site is ineligible, not worked around.
- **Account/credential surface.** Workday/Oracle flows create accounts, type passwords, handle
  emailed codes — widening the vault/verification surface and the no-blind-retry obligations.
- **Shared-host confusion.** On Workable/Lever a receipt must be scoped to the exact posting
  (`hostedReceiptPath`); a loose check could credit the wrong job.
- **Stale markers.** A hand-written/outdated marker can silently start passing a changed page.

### Required safeguards (existing mechanisms only)

- A recorded real confirmation page for the site — never a hand-written/synthetic marker.
- A receipt check as strict as `isAshbyConfirmation` / `isGenericConfirmation`: URL AND visible
  `innerText` words (never HTML), form + submit gone, words present after but absent before the
  press, posting-scoped on shared hosts.
- Never infer submission from a network success: keep NS-436 and NS-529; keep no-blind-retry
  (NS-446/452/453) and `outcome_unknown` via the stale-claim sweep.
- Keep `auto_apply` and the adapter kill switch, the per-ATS/per-host breaker, the one-claim
  idempotency key, pacing + daily caps, and `needs_human` handoff on any uncertainty.
- A terms review proving the site allows automated submission before any fill.
- A written amendment to ADR-0078 naming the site, plus an e2e recording test whose assertions are
  never loosened to get green.
- Keep `headlessSendSite` as the single gate and the `preparable-boundary.test.ts`; admit a site by
  adding it there, not by a bypass.

### Options

| Option | Change | Pros | Cons |
|---|---|---|---|
| **1. Keep the freeze** | No code change | Zero added false-submitted / ToS risk; preserves the provable-receipt promise; throughput can still rise via the Copilot path | Workday/Oracle/Workable/career sites stay bounded by Paul pressing Submit |
| **2. Admit one site at a time behind a recorded receipt** (ADR-0078's own path) | Terms review -> record real confirmation -> add receipt check as strict as `isGenericConfirmation` -> add host to `headlessSendSite` -> amend ADR-0078 -> e2e test; start with form-only sites (e.g. hosted Workable), NOT account creation | Matches the defined lifting mechanism; each step small, reversible via kill switch, provable; raises throughput on the biggest manual buckets without touching the no-evasion line | Slow and per-site; account-wall sites add vault/verification surface; a bot-check site is ineligible and the effort is sunk; ongoing marker-maintenance burden |
| **3. Invest in the extension user-present path** | Leave `headlessSendSite` unchanged; widen the Copilot / armed-window experience (NS-522 one-click fill, multi-page, attach, Mark as submitted) | No new headless risk; the human is present so the receipt is Paul's own eyes (strongest proof); no ToS/bot-check exposure; builds on shipped work | Does not remove the human from the loop, so true unattended throughput does not rise; bounded by hand-presses, just faster ones |

**Recommendation.** Prefer **Option 2 scoped tightly, with a strong dose of Option 3 in parallel.**
Start with form-only sites that do NOT require account creation or emailed codes (e.g. hosted
Workable) to avoid widening the vault/verification surface; defer Workday-account and Oracle-sign-in
flows. Reject SmartRecruiters outright (DataDome bot check, no evasion). Keep investing in the
extension user-present path, which gives faster throughput with Paul's own eyes as the receipt and
no new ToS risk. In all cases keep the Approval Gate, no-fabrication validator, kill switches,
per-host breaker, one-claim idempotency, pacing/caps, the no-blind-retry rules, and the no-evasion
line; never loosen a receipt check or an e2e assertion to gain volume.

## 4. Stays out regardless (the no-evasion line)

None of these is ever proposed in any option. The honest way to go faster is more real submissions
with provable receipts, not getting past a defense.

- **No CAPTCHA solving services.** — ADR-0003 ("No CAPTCHA solving services, fingerprint spoofing,
  or stealth plugins"); AGENTS.md ("No CAPTCHA solving...").
- **No stealth plugins.** — ADR-0003; AGENTS.md "No evasion."
- **No fingerprint spoofing.** — ADR-0003; AGENTS.md "No evasion."
- **No residential/proxy rotation to beat rate limits.** — ADR-0003 (on any challenge, hand off,
  that handoff is the "1 click"); the risk is per-employer-ATS volume, not a thing to route around.
- **No automatic OTP / code / account handling to pass a challenge.** — AGENTS.md live-handoff rule
  (NS-121/NS-436/NS-533: "Never log or save a code or puzzle image"; challenges hand off to Paul).
- **No scheduled crawling of sites whose terms forbid it; nothing loads LinkedIn in the
  background.** — AGENTS.md "No evasion" (NS-476).
- **Never infer submission from a network 2xx.** — AGENTS.md ("Never infer submission from a
  network success"); `docs/history/tickets.md`; receipts stay the authority.
- **Every outbound send still goes through the Approval Gate with a verified `approvalId` /
  `policyDecisionId` and an idempotency key.** — ADR-0002; AGENTS.md "Approval is architecture."
- **A bot-check site is ineligible, not worked around.** — ADR-0003; SmartRecruiters stays frozen
  (`smartrecruiters.ts`, NS-142).

## 5. Decisions for Paul

Each is a concrete yes/no or pick-N. Nothing proceeds without a superseding/amending ADR authored
by Paul.

1. **Cap — leave at 25?** Pick one: **A** keep 25/day as-is, **B** configurable flat N, or **C**
   tiered per-site/per-ATS caps. (Recommendation: A by default; C if more volume is wanted.)
2. **If B or C:** what explicit new ceiling do you want set in `apply-config.ts`, and do you accept
   deleting the NS-143 "never exceed 25" invariant in both code and APPLY-007?
3. **Undo surface gate:** confirm the NS-416 live auto-approval undo surface (`GET
   /approvals/auto-approved` + Activity countdown) is shipped and reliable before any cap raise —
   yes/no?
4. **Honesty boundary:** confirm "own profile only" stays exactly as-is (drafted answers, letters,
   reworded resumes, rule-banked answers, account/Oracle/terms keep needing a click) — yes/no?
5. **Send freeze — which lever?** Pick: **1** keep the freeze, **2** admit one site at a time behind
   a recorded receipt, or **3** widen only the extension user-present path. (Recommendation: 2 + 3.)
6. **If 2:** which first site, and do you confirm starting with a form-only site (e.g. hosted
   Workable) and deferring Workday-account / Oracle-sign-in flows? SmartRecruiters stays rejected —
   agreed?
7. **Pacing:** keep the 90s per-ATS gap and one-in-progress-per-ATS unchanged under any raise —
   yes/no?
8. **Observability:** add the "auto-approvals approaching cap" alert before raising the cap — yes/no?

---

### Open questions (marked unknown — not resolvable in this read-only analysis)

- Is the NS-416 live auto-approval undo surface actually shipped and reliable? ADR-0050 hedged "no
  page shows a live auto-approval to undo yet." **Confirmed shipped** (`apps/web/src/auto-approved.ts`,
  `apps/web/src/undo-countdown.tsx`, `apps/api/src/approval-ports.ts`); ADR-0050's hedge is now stale.
  Reliability at higher volume is the only part still to confirm.
- What real per-employer/per-ATS rate do ATS platforms tolerate before flagging? The 25/day and 90s
  gap are stated as reputation protection, not measured limits. **Unknown — not in the repo.**
- Does the inbox/funnel classification pipeline scale to the extra employer replies a higher send
  rate generates, or does raising the cap just move the bottleneck? **Unknown.**
- An email-based mail receipt **does exist**, in `packages/db` (`mail-receipt-write.ts`,
  `handoff-mail-write.ts`, `mail-status-write.ts`, migration `0162_mail_confirmed_handoff`), reading
  the read-only inbox grant; it is just not under `packages/gateways/src/apply`. So submission proof
  has two real legs today: the visible confirmation-page check and the mail-confirmed handoff. (The
  earlier "no mail receipt" note was scoped only to the apply gateway folder and is corrected here.)
- Which site(s) carry the most `apply_by_hand` volume today (to set admission order)? **Unknown — no
  DB/data access in this task.**
- Should hosted Lever's hand-written deterministic marker be re-recorded before being relied on
  beyond the generic path? **Unknown.**
