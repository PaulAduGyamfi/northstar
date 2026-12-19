# ADR-0091 — A configurable, per-site tiered daily cap within APPLY-007

**Status:** Proposed (agent-drafted under NS-551, #1405; planning only). **Needs Paul's
acceptance — this ADR can never be agent-accepted** (ADR-0016 item 6). · **Date:** 2026-12-19 ·
**Amends:** ADR-0050 (the "Your profile only" rule and its daily cap); touches APPLY-007; uses
ADR-0002, ADR-0090, ADR-0092.

## Context
ADR-0050's built-in "Your profile only" rule auto-approves a package built entirely from Paul's own
details, bounded by a daily cap:

> The rule's own daily limit is 25 (`PROFILE_RULE_MAX_PER_DAY`), counted with today's other package
> approvals by a policy.
> — `docs/adr/0050-send-applications-built-only-from-pauls-own-details.md`

> APPLY-007 | M | P1 | Human-paced execution. Submissions run at realistic pacing, one at a time
> per ATS domain, with daily caps (configurable; default 25/day) to protect the user's reputation
> and inboxes.
> — `docs/requirements/03-auto-apply.md`

`claimSubmission` (`packages/db/src/apply-write.ts`) enforces a **global** rolling-24h cap
(`DailyCapReached`) across all ATS; only the 90s gap (`Paced`) and one-in-progress (`AtsBusy`) are
per-ATS. The ceiling is pinned down-only:

> The settings may lower the limits but never raise them past APPLY-007's defaults, which exist to
> protect Paul's reputation.
> — `packages/db/src/apply-config.ts`

NS-551 needs a **canary cap of 1–2/day on one site** while the global cap stays, because the real
ToS/detection risk is per-employer-ATS footprint, not the global number
(`specs/autonomy-tradeoffs.md` §2, Option C). A flat raise (Option B) would delete the NS-143
"never exceed 25" invariant and load any single ATS harder; this ADR chooses the tiered path.

## Decision
1. **A per-site/per-ATS tiered daily cap, added under the global ceiling.** A new **down-only**
   per-site field in `packages/db/src/apply-config.ts` (validated by the same Zod/`checkApplyLimits`
   path, so a forged `ApplyLimits` throws and the value can only **lower**), and a new
   `candidate_id`-scoped per-ATS/per-host rolling-24h counter in `claimSubmission`
   (`packages/db/src/apply-write.ts`) alongside the existing global cap. The counter counts only
   `countsForPacing` rows (NS-389: only real tries count), under the existing per-candidate row lock.
2. **The global ceiling and the NS-143 invariant stay.** The per-site cap sits **below** the global
   cap; the global `DEFAULT_DAILY_CAP=25` and the `.max(25)` ceiling are **not raised** by this ADR.
   A per-site value above the global ceiling is refused. Code, APPLY-007 and the DB trigger stay in
   lockstep (`profile-rule-sql.test.ts`, the `approval_policy_profile_check` trigger pattern). This
   ADR does **not** delete the "never exceed 25" invariant; it keeps it.
3. **Counting granularity is explicit.** The counter keys on the same dependency as the breaker it
   pairs with (ADR-0092): the ATS (`ats:<ats>`) for Greenhouse/Lever or the apply host
   (`ats:generic:<host-hash>`) for the generic path, so counting and breaking never split. (Which
   one — Open decision in NS-551 Section 6.3; Paul confirms.)
4. **The honesty floors are untouched.** The per-site cap only bounds how many **"Your profile only"**
   packages (ADR-0050) auto-send; `profileOnly` stays false for drafted answers, drafted letters,
   reworded resumes, rule-banked answers, account/Oracle/terms and
   `declined_before`/`offered_by_hand`/`sent_back_by_you`. ADR-0004 provenance runs on every package.
   This ADR does not widen what auto-sends, only how many per site.
5. **Status reports it.** The new per-site hold reason (e.g. `site_daily_cap_reached`) is added to
   `AUTO_SUBMIT_BLOCKER_CODES` in `packages/db/src/auto-submit-blocker-read.ts`, so the read-only
   Status mirror does not under-report why a canary is paced.
6. **Pacing and every other guard stay.** The 90s per-ATS gap, one-in-progress-per-ATS, requisition
   dedupe, the one idempotency key per submission, `auto_apply` and the adapter switches, the
   per-ATS/per-host breakers and posting liveness all stay. Pacing is never relaxed to chase
   throughput.
7. **An "approaching cap" alert precedes any raise.** Before the per-site cap is raised beyond the
   canary value, add the "auto-approvals approaching cap" alert (`specs/autonomy-tradeoffs.md` §2),
   keeping the "Application sent" push per send, so a runaway day is visible immediately.

## Consequences
- + A canary can run at 1–2/day on one site while the global cap holds; aggregate throughput can
  rise later without raising any one employer's footprint.
- + The NS-143 invariant and APPLY-007's reputation protection are preserved.
- − A new counting path in `apply-write.ts` and a new config field — a schema change through the
  single-agent migration lane, every table/query `candidate_id`-scoped.
- − More real submissions still scale inbox/funnel load; the per-site cap bounds it per employer, not
  globally.
- We must keep: the down-only ceiling and the NS-143 invariant; code/requirement/DB-trigger in
  lockstep; the honesty floors; pacing unchanged; the Status mirror current.

## Alternatives considered
- **Option A — keep 25/day flat, no change.** Safest; no throughput gain. The default if Paul wants
  no canary.
- **Option B — a flat configurable N.** Rejected as the primary path: it deletes the NS-143 invariant
  and loads a single ATS harder.
- **Option C — tiered per-site/per-ATS (this ADR).** Targets the real per-employer risk and keeps the
  global invariant (`specs/autonomy-tradeoffs.md` §2 recommendation).
