# ADR-0090 — Per-site headless auto-send behind a recorded confirmation receipt

**Status:** Accepted as written (Paul, 2026-12-20, "I'm accepting adr0090") · **Date:** 2026-12-19
· **Amends:** ADR-0078 (the headless-send freeze); uses ADR-0003, ADR-0004, ADR-0050, ADR-0088
(NS-549). Agent-drafted under NS-551 (#1405); an agent can't accept it (ADR-0016 item 6).

**Note on references (added at acceptance, wording unchanged):** the draft ADR-0092 it names was
dropped (Paul's choice, 2026-12-19). Its per-site switch, send-time check and breaker are
ADR-0093 (as amended by ADR-0097), and its per-site cap is ADR-0095. Read "ADR-0092" below as
those records.

## Context
ADR-0078 froze headless sending to Greenhouse, Ashby, Lever and SmartRecruiters and set the
mechanism for lifting it:

> Lifting the freeze for one site needs a recorded confirmation page and a receipt check, and an
> amendment to this ADR.
> — `docs/adr/0078-headless-sending-on-four-job-sites.md`

NS-551 wants Northstar to apply to a newly posted job and record it as submitted/applied **without
Paul tapping each package**, on the no-gate sites only. Today the freeze still routes everything to
the extension Copilot where Paul presses Submit, and only Ashby and hosted Lever have a recorded,
strict on-page receipt (`packages/gateways/src/apply/ashby-confirmation.ts`,
`packages/gateways/src/apply/generic-confirmation.ts`). Greenhouse sends headless but its
confirmation marker is still hand-written:

> the confirmation markers are "still hand-written: recording a confirmation page needs a
> submission (#794 item 8)".
> — audit of `packages/gateways/src/apply/adapters/greenhouse.ts`

The deterministic Lever adapter marker is looser than the general-filler receipt and
`.claude/rules/gateways.md` already flags it:

> Lever's still matches on less, since it can't submit yet (#794 item 5); tighten it before it can.
> — `.claude/rules/gateways.md`

This amendment keeps the freeze's premise — "a product sold to other people can't send applications
it can't prove were received" — and defines how one site at a time becomes eligible for **unattended**
send.

## Decision
1. **The freeze stays the default and `headlessSendSite` stays the single gate.** A site becomes
   eligible for unattended send only by being added to `headlessSendSite`
   (`packages/domain/src/preparable.ts`) behind the receipt condition below. `headlessFrozen`
   remains true for every other site, and `packages/domain/src/preparable-boundary.test.ts` still
   asserts no product code names `liftHeadlessFreezeForTests`. A site is admitted by editing that
   gate, never by a bypass.
2. **Admission is per site, one at a time, and each needs all of:**
   - a **terms review** proving the site allows automated submission (ADR-0003);
   - a **recorded real confirmation page** from an actual submission — never a hand-written or
     synthetic marker (#794 items 5 and 8 for Lever and Greenhouse respectively);
   - a **receipt check as strict as `isAshbyConfirmation`** (`ashby-confirmation.ts`): both URLs
     parse, exact host and `https`, form and submit gone, the confirmation words present in
     `visibleText` (innerText, never HTML) **after** the click and **absent before** it, and
     **posting-scoped** on a shared host (`hostedReceiptPath`, as `generic-confirmation.ts` does);
   - a two-signal proof verdict (ADR-0088 / NS-549) wiring the on-page receipt and the
     mail-confirmed receipt into one recorded verdict;
   - this ADR amended to **name the site** and an e2e recording test whose assertions are never
     loosened to get green.
3. **No marker is ever relaxed to gain volume.** `.claude/rules/gateways.md` holds: never text alone
   (a job description or a re-shown form can carry it); a marker reads only `visibleText`; the
   Ashby/general-filler strictness is never relaxed. Greenhouse's hand-written marker
   (`adapters/greenhouse.ts`) must be **re-recorded** from a real page before its on-page receipt is
   trusted for unattended send; the deterministic Lever marker (`adapters/lever.ts`, words-alone
   today) must be **tightened** to URL + visible words before any deterministic Lever send.
4. **Scope of this amendment: the no-gate deterministic/general-filler sites only** — Greenhouse,
   hosted Lever (`jobs.lever.co`) and Ashby (`jobs.ashbyhq.com`). A posting that needs a CAPTCHA,
   login, account step or emailed code is excluded up front and stays on the extension Copilot
   (`copilotUrlOf`/`copilotFillAt`). SmartRecruiters stays frozen (DataDome bot check,
   `smartrecruiters.ts`, ADR-0078 item 1). No account/Oracle/Workday flow is admitted here.
5. **Any challenge at run time stops and hands off.** The live human-present path
   (`packages/gateways/src/apply/browser/launch.ts`, `LIVE_CHECKS`/`liveVerification`) is for a
   signed-in person; an **unattended** admitted send must **stop and hand off** on any challenge —
   never an auto-OTP, never an auto-account-creation, nothing logged for a code or puzzle image
   (ADR-0003; NS-121/NS-436/NS-533).
6. **Receipt stays the authority; never a network 2xx.** An admitted site records submitted/confirmed
   only on the strict on-page receipt **or** the mail-confirmed receipt
   (`packages/db/src/handoff-mail-write.ts`, `packages/db/src/mail-receipt-write.ts`), never from a
   network success and never because a field was marked valid/invalid (NS-436/NS-529). No-blind-retry
   holds: an ambiguous or uncertain run becomes `needs_human`/`outcome_unknown`, never a resend
   (NS-446/452/453).
7. **Admission is reversible.** A site is re-frozen by removing it from `headlessSendSite` and
   reverting this amendment; its per-site kill switch and breaker (ADR-0092) pause it at once with
   nothing claimed.
8. **Send mechanism: direct API POST is preferred where the apply API is stable and token-free;
   browser fill otherwise.** An admitted site may send by constructing the payload from a
   **fetchable, documented question schema** and POSTing it directly (a GET-first form/CSRF token
   is allowed; a browser is not required), **only where** the apply endpoint is public/documented
   and stable, the schema is fetchable, and the resume-upload call is known. Today that is
   **Greenhouse alone**: Northstar already fetches its public job-board question schema
   (`readGreenhouseForm`, `?questions=true` — the JSON its hosted form is built from), so a direct
   POST is the preferred, more robust and cheaper path there — once the slice verifies Greenhouse's
   current *submit* endpoint, resume-upload call and any form/CSRF token against its public surface
   (none of which is in the repo). Where the apply endpoint is a **private internal** one, needs a
   token a browser script earns, needs a login, or the payload cannot be built deterministically
   from a fetchable schema, the site stays on **browser fill**: this is **Lever** (invisible
   hCaptcha token, private endpoint, no fetchable schema — NS-467/NS-480/NS-533) and **Ashby**
   (DOM-only form schema, private internal submit endpoint). The mechanism changes nothing else in
   this ADR: a direct POST still goes through the Apply Gateway with a verified `policyDecisionId`
   (ADR-0002/ADR-0092), still runs provenance (ADR-0004), **never** claims submitted from a network
   2xx (item 6 — only the receipt/NS-549 verdict does), carries the one idempotency key, and
   **stops and hands off on any CAPTCHA/login/account step** (item 5, ADR-0003). Blindly replaying a
   private internal endpoint is never the clean path.

## Consequences
- + One site at a time can send with no tap, each behind a recorded, provable receipt — the biggest
  manual bucket shrinks without touching the no-evasion line.
- + The receipt-verified-only promise is kept: no site is admitted until it can prove receipt.
- − Per-site, slow work: a terms review, a real recorded page, a strict check and an e2e test for
  each site; Greenhouse and Lever each need marker work first.
- − Recording a real Greenhouse confirmation needs a live submission (work only Paul can do,
  ADR-0016 item 8) — a `needs:paul` step.
- We must keep: `headlessSendSite` as the single gate and `preparable-boundary.test.ts`; receipt
  checks never loosened; the no-evasion line; the no-blind-retry rules; the mail leg's tag/thread
  scoping.

## Alternatives considered
- **Lift the freeze globally.** Rejected: it breaks the provable-receipt promise and admits
  bot-check sites.
- **Trust Greenhouse's hand-written marker for unattended send now.** Rejected: a re-shown form or
  a quoted job description could pass it; the marker must be re-recorded (#794 item 8).
- **Admit account/Oracle/Workday flows.** Deferred: widens the vault/verification surface; out of
  NS-551 scope (`specs/autonomy-tradeoffs.md` §3, Option 2 scoped tightly).
- **Browser fill for every admitted site (never a direct POST).** Rejected as a blanket rule: where
  an ATS exposes a public/documented apply API and a fetchable question schema (Greenhouse), a
  direct POST is more robust and cheaper and avoids the whole DOM-drift/proxy surface (item 8). It
  is kept only as the fallback where the endpoint is private, token-gated or the schema is DOM-only
  (Lever, Ashby).
- **Direct POST for every site by reverse-engineering its internal apply endpoint.** Rejected: a
  private internal endpoint is undocumented and unstable, token-gated submissions (Lever's invisible
  hCaptcha) would require solving/earning a token (no evasion, ADR-0003), and a schema that is not
  fetchable cannot build a deterministic payload — so the direct path is admitted only on a
  documented public surface, never by replaying a private one.
