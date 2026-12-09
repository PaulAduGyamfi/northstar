# NS-362: Per-route LLM budgets, rollups and eval cost gates

Status: in progress (slice 2)
Issue: #724 (agent-filed, Parent: #493)
Requirements: RES-009 (spend caps), OBV-003 (tokens, cost and latency per call), NFR cost
Rules that apply: ADR-0013, ADR-0021 (amended by ADR-0044, slice 2), `.claude/rules/llm.md`, `.claude/rules/web.md`,
`.claude/rules/db.md`

## Why
The spend cap is global: one busy route can use the whole day's money before the others run.
Status shows today's and this month's total, but not which route spent it. And CI's eval gate
looks only at the pass count, so a prompt change that doubles a route's tokens goes through.

## Behavior
**Slice 1: eval cost gates (`evals/` only).**
- `baseline.json` may also hold the accepted run's `inputTokens`, `outputTokens` and `costUsd`
  (all optional, so every existing baseline still reads).
- `--live --update-baseline` (and `--record --update-baseline`) writes them from the run.
- The gate (`compareToBaseline`) still fails below the baseline's passes or on a changed case
  count. Where the baseline holds them, it now also fails when the run's total tokens (in plus
  out) or its cost rise more than `COST_RISE_LIMIT` (25 %) above the baseline's, naming which.
  A run whose cost is unknown (a model with no price) is never failed on cost. A drop never fails.
- The existing baselines are eval sets, so this slice doesn't edit them: each route's cost gate
  starts once Paul next runs `--record --update-baseline` for it (one run for the baseline and
  the fixtures CI replays). Nothing about passes changes, so
  no threshold is loosened.

**Slice 2: per-route budgets and the per-route rollup (no schema change).**
- An optional per-route daily cap beside the global caps (`LLM_ROUTE_DAILY_CAPS_USD`,
  `route=dollars` pairs, read by `loadLlmBudget`); a route at its own cap is held back like the
  global cap holds a priority. Spend per route today comes from `llm_spend`.
- Status's "AI help costs" card lists each route's calls and cost today and this month.
- The route's own cap holds at 100 % whatever the route's priority (it is that route's own limit,
  not a share of everyone's), after the global caps; the embedding client uses the same check.
  A malformed setting stops the entry point naming the setting only. A route with its own cap
  and no spend yet still shows, so the cap Paul set is visible.

**Slice 3: errors and latency per route (a migration, after the migration lane is free).**
- Each call's outcome kind and latency are stored with its spend; the card adds them.

## Acceptance criteria
- [x] Slice 1: the gate fails a rise over the limit in tokens or cost, passes a drop or a rise
      within it, and ignores a baseline without them or an unknown cost (tests).
- [x] Slice 1: `--update-baseline` writes tokens and cost (test).
- [x] Slice 2: a route at its own daily cap is held back, others run (tests); the card lists
      routes (tests).
- [ ] Slice 3: errors and latency are stored and shown (tests).
- [ ] AGENTS.md and the rules describe each slice.

## Failure modes
A baseline with a bad token or cost field is "invalid baseline", as today. In slice 2 a spend read
that fails holds the call back as the global cap's read does.

## Observability
No new events. Slice 2's card reads `llm_spend` only.

## Out of scope
Changing any route's prompt, model or recorded fixtures; editing existing baselines.

## Open questions
None.
