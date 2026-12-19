# NS-546: Read-only run-telemetry metrics in funnel (VECTRA Phase 1)

Status: draft, waiting on Paul's plan approval and ADR-0087 (Proposed, [docs/adr/0087-run-telemetry-metrics-derived-on-read.md](../../docs/adr/0087-run-telemetry-metrics-derived-on-read.md))
Requirements: OBV-004 ("submission success rate per adapter"), vision S1 ("% of applications fully
autonomous"), APPLY-008 (network success is never proof), OBS-004 (no silent failures), DX-003
(fewer than 20 data points says "insufficient data")
Rules that apply: ADR-0087 (Proposed, this ticket), ADR-0002, ADR-0012, ADR-0059, ADR-0016 item 6;
`.claude/rules/db.md` (read-only, candidate-scoped, codes and counts only); parent #1388
(`specs/vectra-architecture.md` §4 Phase 1 item 1 on branch `vectra-step1-audit`)

## Why
Northstar has no way to say how well its own submissions are going. The pipeline metrics count
outcomes from employers (replies, interviews). Nothing measures the engine itself: how often a
press ends on a page Northstar can prove was a confirmation, how often it ends with no proof, how
much ran without Paul, and how often a form couldn't be mapped. VECTRA's Phase 1 asks for that
surface first, because it touches no submission behaviour and builds on data that already exists.

## Behavior
A read-only reader and a pure aggregator give these four metrics, overall and per ATS, for one
candidate. Every rate has the numerator `k`, the denominator `n`, a Wilson interval, and
"insufficient" below `MIN_SAMPLE` (20). The definitions below are the proposal in ADR-0087; Paul
settles them.

**The population** is the candidate's finished `apply_submission` rows (status `submitted` or
`needs_human`) whose `started_at` falls in the window, by default the last 90 days. In-progress rows
are left out. So are `status_conflict` stops, where nothing was attempted. The ATS is the row's own
`ats` (`SUBMISSION_ATS`: greenhouse, lever, ashby, smartrecruiters, generic).

1. **Verified-submit rate.** `k` is the attempts that ended proven sent, and `n` is all attempts in
   the population. Proven sent means either of two things:
   - a DOM confirmation: status `submitted`, which always has its `submission_proof` row;
   - a tagged mail receipt that cleared its handoff: `apply_handoff_done.outcome = 'mail_confirmed'`.

   The two counts are also shown apart. A network success never counts (APPLY-008, ADR-0059).
2. **Silent-failure rate.** `n` is the attempts with a press row (`apply_submission_press`), and `k`
   is those still unproven: neither proof above. They split by how they stand now, as codes:
   - still open (no handoff outcome);
   - Paul's own "I submitted it" (`submitted`; his word, not proof);
   - Paul's "it didn't go through" (`retry_not_sent`);
   - given up (`gave_up`).
3. **Autonomous-completion rate.** It is per application, not per attempt. `n` is the candidate's
   applications whose `application.submitted` event falls in the window, and `k` is those whose
   `submittedVia` is `auto` (a rule approved it and Northstar sent it, with no click from Paul).
   `approved` (Paul approved, Northstar sent) is shown beside it as "sent by Northstar".
   `handoff` and `by_hand` stay in `n`. The ATS is the application's newest `apply_submission.ats`,
   or `none` when Northstar never claimed it.
4. **Form-mapping coverage (proposed in place of "field-fill accuracy").** `n` is all attempts, and
   `k` is those that didn't stop as `unmapped_required` or `form_changed`.

   Today no stored row compares what was typed with what was approved. `submission_proof.field_values`
   is the plan's own values, so comparing it with the package is the package against itself. A
   true accuracy figure needs new, stored per-attempt counts: a schema change and Paul's decision.
   This ticket gives the honest proxy and names it as one.

The reader returns counts and codes only: no label, field value, URL, host, company or text. It
leaves nothing in an event, span or log but counts. It stores nothing: it derives on read, like
`readApplicationHistories`.

**Where it is read.** A new `GET /pipeline/telemetry` (`auth: "session"`) returns the result, its
shape held by a zod schema like `GET /pipeline/diagnostics`'s. No web page in this ticket.

## Acceptance criteria
- [ ] `readRunTelemetryRows` (packages/db) is read-only and candidate-scoped. On PGlite, with
      another candidate's rows present, it returns only the candidate's own rows in the window,
      with codes, booleans and times only.
- [ ] `runTelemetry` (packages/funnel, pure) gives each metric's exact `k`, `n` and interval
      overall and per ATS for synthetic rows. Below 20 a rate is `insufficient`, with a null rate.
- [ ] `status_conflict` and in-progress rows are left out. A `mail_confirmed` handoff counts as
      verified, and a network success can't (no such input exists).
- [ ] A press with no proof counts as a silent failure in each of the four states.
- [ ] `GET /pipeline/telemetry` needs the session, answers its zod shape, and answers 503
      `unavailable` when the read throws.
- [ ] A test shows the result holds no string but fixed codes (the ATS list and the state codes).

## Failure modes
- The database is down or slow: the endpoint answers 503 `unavailable`, the same as diagnostics.
  Nothing retries.
- Few attempts: each rate says "insufficient", never a number on fewer than 20.
- The read is capped like `readApplicationHistories` (`MAX_HISTORIES`, 5000 rows) and says when it
  was capped.

## Observability
One span, `funnel.telemetry`, with row counts and whether the read was capped. No event: it is a
read.

## Out of scope
- A stored `telemetry_runs` table (unless Paul chooses it in ADR-0087).
- True field-fill accuracy (needs new stored data).
- An OTel Meter, dashboards or an `ops/` folder (OBV-004/006, Phase 1 item 4).
- The two-signal proof record (Phase 1 item 2).
- A web page.
- Latency.
- Any change to how submissions run.

## Open questions (Paul, through ADR-0087)
1. Derive on read (proposed) or store a snapshot table?
2. Are the four definitions right? In particular:
   - Does Paul's "I submitted it" after an unproven press count as a silent failure? (Proposed:
     yes, it stays unproven, with its own code.)
   - Is autonomous `auto` only? (Proposed: yes, with "sent by Northstar" beside it.)
3. Accept form-mapping coverage as the proxy now, and make true field-fill accuracy a later ticket
   with stored counts? Or hold the whole fourth metric until that data exists?
4. The window: 90 days by default, with a `days` parameter (7 to 365)?
