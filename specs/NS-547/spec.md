# NS-547: Submission latency per tier (VECTRA Phase 1, item 4)

Status: approved by Paul 2026-12-19 ("Whatever you suggest": A1, B1, the tier mapping, 30 days, p90); built on ns-547. Parent: #1388
Requirements: OBV-004 (golden signals: latency; the time-to-apply SLI), OBV-001, OBS-004, DX-003
Rules that apply: ADR-0008 (Proposed), ADR-0007, ADR-0012, ADR-0016 (items 6, 10–15), ADR-0078,
`.claude/rules/gateways.md`, `.claude/rules/db.md`, `.claude/rules/web.md`, and the approved
plan `specs/vectra-architecture.md` §4 Phase 1 item 4 (branch `vectra-step1-audit`).

## Why

The VECTRA plan asks for "latency per tier from existing spans". Paul wants to see how long
Northstar takes to send an application, and whether the general filler is much slower than the
recorded job sites. That tells him where time goes before anything else in VECTRA is tuned.

## What exists today (read from the code, 2026-12-19)

- **No production export.** The apply path emits spans: `apply.submit`, `apply.generic_read`,
  `apply.account_step`, `apply.oracle_step`, `apply.proxy`, `apply.browser_close` and
  `db.application.transition`. They are built only on `@opentelemetry/api`, and no tracer
  provider is registered outside tests (`@opentelemetry/sdk-trace-base` is a dev dependency
  everywhere). Every production span is therefore a no-op: **latency from spans has no data
  today.** ADR-0008 (the observability stack) is still Proposed. There is no OTel Meter anywhere
  (OBV-004 is unbuilt).
- **The ledger already has the numbers.** Each submission attempt is one `apply_submission` row.
  The row is claimed before the browser starts. Its `started_at` and its `finished_at` (set when
  it closes as `submitted` or `needs_human`) both come from the database clock
  (`northstar_gate_now()`), so the two use one clock. The row also has `ats`, `status` and the
  `needs_human` reason code. No field value, label, URL or host is stored there.
- **There is no API tier.** All four recorded job sites (`greenhouse`, `lever`, `ashby`,
  `smartrecruiters`) submit by driving a browser, as does the general filler (`ats = generic`).
  No path posts an application to a job site's API.

## Tiers (inferred, see open question 1)

The approved plan names "tier" but never defines Tier 0, 1 and 2. This spec maps them onto the
code paths that exist:

| Tier | Meaning | `apply_submission.ats` today |
|---|---|---|
| 0 `api` | Submitted through the job site's own API | none: no such path exists |
| 1 `compiled` | A recorded adapter for a known job site | `greenhouse`, `lever`, `ashby`, `smartrecruiters` |
| 2 `fallback` | The general filler (any careers site) | `generic` |

Tier 0 is always reported as "no path yet", never as 0 seconds. Hand-offs, the extension's fill
and by-hand applications are Paul's own time, not the engine's, so they are not tiers.

## Behavior

1. **A plain summary in `packages/domain`** (`submission-latency.ts`, no I/O):
   - `TIERS` and `tierOf(ats)` implement the table above. An unknown code maps to `null` and is
     left out.
   - `latencySummary(rows)` gives, per tier and per ATS, split by outcome (`submitted` and
     `stopped`, meaning `needs_human`):
     - the count;
     - the median and the 90th percentile in seconds (nearest rank, deterministic).
   - It skips rows still `in_progress`.
   - It skips `status_conflict` stops, which end before the browser opens.
   - It skips `outcome_unknown` rows. Those are closed by the stale sweep, so their finish time
     is the sweep's, not the run's.
   - It skips rows whose finish is before their start, and counts them as `skipped`.
   - Below `MIN_SAMPLE` (20) a group gives its count only and `enough: false`, never a
     percentile (DX-003, as `pipeline-metrics.ts` does).
2. **A read in `packages/db`** (`submission-latency-read.ts`): `readSubmissionDurations(db,
   candidateId, since)` selects only `ats`, `status`, `reason`, `started_at` and `finished_at`
   for one candidate's rows since a day.
   - No ids leave it.
   - No schema change and no migration.
   - It reads only; nothing writes.
3. **A span attribute** in `packages/gateways`: `apply.submit` gains
   `northstar.apply.tier` (`compiled` or `fallback`, a code), next to the existing
   `northstar.apply.ats`. Once spans are exported (ADR-0008), each span's own duration is
   already the per-tier latency. Nothing else about the span changes.
4. **Where Paul sees it**: Paul call B below. The recommended default is a session endpoint
   plus a section on the metrics page.

## Paul calls (decide before code)

**A. The OTel Meter (OBV-004).**
- **1. No Meter now (recommended).** Latency is derived on read from the ledger. The span
  carries the tier code for when ADR-0008 lands.
- **2. A histogram through `@opentelemetry/api`'s `metrics.getMeter`.** Name it
  `northstar.apply.duration`, in seconds, with attributes `tier`, `ats` and `outcome`.
  - It needs no new dependency, because the api package is already one.
  - It records into a no-op until a MeterProvider and exporter exist. Those need ADR-0008
    accepted, SDK dependencies and a collector in compose: the OBV-004/006 ticket and `ops/`.
  - So option 2 adds code that measures nothing today.

**B. Where the numbers show.**
- **1. Recommended:** `GET /pipeline/latency` (session) and a section "How long sending
  takes" on `/pipeline/metrics`.
  - The section is read apart from the other reads, so it fails alone.
  - Times are in words ("about 2 minutes").
  - A group below 20 reads "too few yet".
  - Tier 0 reads "Northstar doesn't send this way yet".
  - It is a component of its own, so it doesn't collide with whatever NS-546 (#1389) adds to
    that page.
- **2. Status page** instead of metrics.
- **3. Functions only this slice**, with no surface. The numbers would not be visible until a
  later ticket.

**C. Tier names.** Is the mapping above what you meant by Tier 0/1/2? If the VECTRA brief meant
something else (for example LLM tiers), this spec changes before code.

## Acceptance criteria

- [x] `tierOf` maps the four recorded sites to `compiled`, `generic` to `fallback`, and anything
      else to `null` (domain test).
- [x] `latencySummary` skips `in_progress`, `outcome_unknown`, `status_conflict` and negative rows, and counts the
      skipped ones (domain test).
- [x] Median and 90th percentile match hand-computed nearest-rank values on a fixed set
      (domain test).
- [x] A group with 19 rows has `enough: false` and no percentiles; one with 20 has both
      (domain test).
- [x] Tier `api` is always present with count 0 and `noPath: true` (domain test).
- [x] `readSubmissionDurations` returns only the five columns, and only the asked candidate's
      rows since the given day (db test on PGlite).
- [x] A source test fails if the read selects any other column.
- [x] `apply.submit` sets `northstar.apply.tier` for a recorded site and for the general filler
      (gateways span test with an in-memory exporter).
- [x] If B1: the endpoint refuses without a session (401). It answers the summary and nothing
      personal. The web section shows "too few yet" under 20 and words for times. The
      plain-words, readability and phone tests pass.
- [x] `pnpm turbo run lint typecheck test build` passes in every touched package.

## Failure modes

- **The ledger read fails or is slow.** The endpoint answers its error and the web section
  shows `Unreadable` alone. Nothing else on the page is affected. The read is one select over
  one candidate's rows with a day bound. There is no index on `started_at` today. Daily caps
  (APPLY-007) keep the ledger to hundreds of rows, so none is proposed. If one is ever needed,
  that is a schema change and goes back to Paul first.
- **Clock skew.** None: both stamps come from the database clock. A negative duration is
  skipped and counted.
- **Crashed runs.** `outcome_unknown` rows are excluded so a sweep's delay never reads as a
  slow submission. They stay visible as stuck work (RES-007), as now.
- **Account steps.** A run with an account step (sign-up or sign-in) is longer. It is still
  one submission, and its duration includes the account step. The split by outcome keeps
  stopped runs apart.

## Observability

- New span attribute: `northstar.apply.tier` on `apply.submit` (a code).
- Under A2 only, a histogram `northstar.apply.duration`.
- No new event: this is a read, not an action.
- No PII anywhere: codes, counts and seconds only.

## Out of scope

- An exporter, tracer or meter provider, a collector, Grafana or `ops/`. These belong to
  ADR-0008 and the OBV-004/006 ticket, and need Paul.
- Time-to-apply from approval to send, and queue wait. These are other SLIs; they could follow
  once B is settled.
- LLM call latency (`llm.call` spans), which is not a submission tier.
- The rates in NS-546 (verified-submit, silent-failure and others), and anything in
  `packages/funnel`.
- Any change to how or when Northstar submits.

## Open questions (decided 2026-12-19)

Paul answered "Whatever you suggest will help me reach my goal", so the recommendations stand:
A1 (no Meter now), B1 (the metrics page and `GET /pipeline/latency`), the tier mapping above, a
30-day window (`LATENCY_WINDOW_DAYS`) and the 90th percentile.

## Plan

1. **Domain:** `submission-latency.ts` plus its test (tiers, summary, percentiles,
   `MIN_SAMPLE`).
2. **DB:** `submission-latency-read.ts` plus a PGlite test and a column tripwire. Exported from
   the package index.
3. **Gateways:** the `northstar.apply.tier` attribute on `apply.submit` (both branches) plus a
   span test.
4. **Under B1:**
   - `apps/api` `GET /pipeline/latency` (session) plus a test;
   - `apps/web` `src/submission-latency.ts` (words) plus `app/pipeline/metrics/latency-section.tsx`
     plus tests.
5. **Under A2:** the histogram in the same place as step 3, plus a test with an in-memory
   meter reader. That needs `@opentelemetry/sdk-metrics` as a dev dependency, which needs
   Paul. This is one more reason A1 is recommended.
6. **Docs and review:**
   - an entry in `docs/history/apply-gateway.md` and `docs/history/web.md`;
   - the `.claude/rules/web.md` line for the new section;
   - /verify, then the reviewer and the security-reviewer.
   - The PR is not merged without Paul.

Estimated diff: about 250 lines under A1 + B1, tests included. No dependency and no migration.
