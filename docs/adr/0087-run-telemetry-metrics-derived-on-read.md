# ADR-0087 — Run-telemetry metrics, defined and derived on read

**Status:** Accepted as written (Paul, 2026-12-19: "Yes" to the NS-546 plan and this record; all four open questions settled as proposed) · **Date:** 2026-12-19

## Context
VECTRA's Phase 1 (`specs/vectra-architecture.md` §4 item 1, approved by Paul 2026-12-19, tracked in
#1388) asks for a run-telemetry surface: how often a submission ends proven sent, how often it ends
with no proof, how much runs without Paul, and how well forms are filled. OBV-004 asks for a
"submission success rate per adapter", and vision S1 asks for the "% of applications fully
autonomous". No document defines these rates today.

The data already exists in append-only tables:
- `apply_submission`: one row per attempt, with status `submitted` or `needs_human`, a `reason`
  and `ats`.
- `submission_proof`: written in the same transaction as `submitted`, a DOM confirmation on a
  known path.
- `apply_submission_press`: submit was pressed, or may have been.
- `apply_handoff_done.outcome`: including `mail_confirmed`, a tagged receipt from a verified sender
  (NS-427, migration 0179).
- The `application.submitted` event: its `submittedVia` (`auto`, `approved`, `handoff`, `by_hand`).

Three rules force the shape:
- A network success is never proof (APPLY-008, ADR-0059).
- Labels and field values are Paul's data: they may not enter tables, events, spans or logs
  (`.claude/rules/db.md`, NS-537).
- Funnel and pipeline metrics are derived on read and never stored. `MIN_SAMPLE = 20` with a
  Wilson interval (`packages/domain/src/pipeline-metrics.ts` `rate()`, DX-003).

No stored row compares what was typed into a form with what Paul approved.
`submission_proof.field_values` holds the plan's own values, built from the package, so comparing
them is the package against itself.

## Decision
1. **Derive on read; store nothing.**
   - `readRunTelemetryRows` in `packages/db` is a read-only, candidate-scoped query over the tables
     above. It returns per attempt: `ats`, `status`, `reason`, pressed (yes/no), DOM-proven (yes/no),
     handoff outcome code, and `started_at`. Per submitted application it returns `submittedVia`,
     the newest `ats` and the time.
   - It returns codes, booleans and times only, capped at 5000 rows like `readApplicationHistories`.
   - `runTelemetry` in `packages/funnel` is pure code that turns those rows into rates.
   - `GET /pipeline/telemetry` (`auth: "session"`) serves the result.
   - No table, migration, event, OTel Meter or `ops/` folder.
2. **The population.** It is the candidate's finished attempts whose `started_at` is in the window
   (default 90 days, 7 to 365). In-progress attempts and `status_conflict` stops (nothing was
   attempted) are left out. The ATS is the attempt's `ats` (`SUBMISSION_ATS`).
3. **Verified-submit rate.**
   - `k` is the attempts proven sent: a DOM confirmation (status `submitted`), or a handoff closed
     `mail_confirmed`. The two are also shown apart.
   - `n` is all attempts.
   - A network signal is never an input.
4. **Silent-failure rate.**
   - `n` is the attempts with a press row.
   - `k` is those with neither proof in item 3.
   - Each is coded by its state now: `open` (no handoff outcome), `paul_said_sent` (`submitted`:
     Paul's word, not proof), `not_sent` (`retry_not_sent`), `gave_up`.
5. **Autonomous-completion rate.**
   - It is per application.
   - `n` is the applications whose `application.submitted` falls in the window.
   - `k` is those with `submittedVia = 'auto'`.
   - `auto` + `approved` is shown beside it as "sent by Northstar".
   - The ATS is the application's newest attempt's `ats`, or `none`.
6. **Form-mapping coverage, not field-fill accuracy.**
   - `k` is the attempts that didn't stop as `unmapped_required` or `form_changed`.
   - `n` is all attempts.
   - It is named as a proxy. True field-fill accuracy needs new stored per-attempt counts (fields
     planned, fields read back equal), which is a schema change and a later ticket.
7. **Reporting rule.**
   - Every rate is `domain`'s `rate(k, n)`: below 20, `enough: false` and no number.
   - The result holds only numbers, the ATS codes, `none` and the state codes in item 4.
   - Its one span, `funnel.telemetry`, holds row counts and a capped flag.

## Alternatives considered
- **A stored `telemetry_runs` snapshot (VECTRA's shape).** It breaks the "derived, never stored"
  pattern, adds a migration in the one-agent-at-a-time lane and a second copy of the facts to keep
  equal, and buys nothing at Paul's volume. Held as the fallback if a read ever gets too slow.
- **Counting a network success as a verified submit.** Forbidden by APPLY-008 and ADR-0059.
- **Field-fill accuracy from `submission_proof.field_values` against the package.** It compares the
  plan with itself, so it would always read about 100 % and mislead.
- **Autonomous as `auto` + `approved`.** It hides the difference vision S1 asks about: every
  `approved` send needed Paul's click. It is shown, but beside the headline rate, not as it.
- **A ticket for the Meter and dashboards now (OBV-004/006).** That is Phase 1 item 4, and `ops/`
  needs its own ticket.

## Consequences
- Paul gets the engine's own rates per ATS with no new table or data, and the rates can't drift
  from the ledger they read.
- Each read costs one query over at most 5000 rows. If that grows slow, item 1's fallback (a
  snapshot) needs a new ADR.
- Field-fill accuracy stays a proxy until stored counts exist. The name says so, so nobody reads it
  as more.
- A press Paul later calls sent still counts as a silent failure. The rate measures what Northstar
  could prove, not what happened. Its state code shows the difference.
- The four definitions become the contract any later dashboard, Meter or alert (OBV-005) must use.

## Settled on acceptance
1. Derived on read; nothing stored.
2. Items 3–5 as written: `paul_said_sent` counts as silent, and autonomous means `auto` only.
3. Form-mapping coverage ships now as the named proxy; true field-fill accuracy is a later ticket
   with stored counts.
4. The default window is 90 days (7 to 365).
