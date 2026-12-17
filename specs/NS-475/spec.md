# NS-475: Model tiers per route, priced, with a cost-per-application method

Status: draft
Requirements: RES-009 (spend cap), OBS-001 (cost metering per call); parent #1191 (SaaS Phase 1)
Rules that apply: ADR-0006 (LLM strategy), ADR-0013 (gateway fixtures and evals), ADR-0021
(spend cap by route priority), ADR-0044 (per-route daily caps), `.claude/rules/llm.md`,
ADR-0076 (this ticket, Proposed)

## Why
The SaaS target is at most $0.05 of model spend per application. ADR-0006 allows one default
model, and a cheaper tier only after an eval shows equal quality and an ADR amendment records it.
So the gateway needs a way to say "this route runs on the small tier" without a code change in the
caller, prices for every tier, and a written method for estimating what one application costs
today. No route moves yet: Paul approves the eval budget first, and each route's eval is then
re-recorded under its proposed tier.

## Behavior
- `packages/llm` names three tiers: `small` (`claude-haiku-5-5`), `mid` (`claude-sonnet-5-5`) and
  `top` (`claude-opus-5-5`, the default). A route may name a `tier`; `modelOf(route)` gives the model
  a route runs on (an explicit `model` wins, then the tier, then the default).
- `buildRequest`, the call record and the eval report use `modelOf`. A route on the small tier
  sends no server-side `fallbacks` (Haiku 5.5 has none; the API would refuse the request). Every
  route today names no tier, so every request is byte-for-byte what it was (fixture keys unchanged).
- `pricing.ts` prices all three tiers. Haiku 5.5 has two rate cards: a prompt over 100K tokens
  (input, cache reads and cache writes together) is priced at the long-prompt card.
- ADR-0076 amends ADR-0006: the three tiers, a proposed tier per route with the reason, and the
  rule that a route moves only after its eval is re-recorded on the new tier at or above baseline.
- ADR-0076 also writes the method for estimating model spend per application from `llm_spend`
  and the routes a package uses. No real numbers.

## Acceptance criteria
- [ ] A test pins every registered eval route to the top tier (no route moved).
- [ ] `modelOf` tests: explicit model, tier, default.
- [ ] `buildRequest` for a small-tier route names Haiku 5.5 and sends no `fallbacks`; a top-tier
      route's request is unchanged.
- [ ] `costUsd` prices Haiku 5.5 at both rate cards; Opus and Sonnet tests unchanged.
- [ ] `pnpm --filter evals eval --all` replays at baseline (no threshold or fixture change).
- [ ] ADR-0076 exists, Proposed.

## Failure modes
- A tier model missing from the price table: `costUsd` answers null and the spend cap meters at
  the ceiling (unchanged ADR-0021 behaviour). A test keeps every tier priced.
- Nothing calls a model differently today, so no new runtime failure.

## Observability
`llm.call` spans and `CallRecord.modelRequested` now come from `modelOf`; identical values today.

## Out of scope
- Moving any route to a cheaper tier, re-recording evals, changing eval thresholds.
- Live model calls, migrations, AGENTS.md prose (NS-471 is shrinking it).
- A settings-file override of a route's model: a tier change is a code change with an eval
  (ADR-0006), never a setting.

## Open questions
- Haiku 5.5's thinking defaults differ (effort default `medium`, adaptive on); routes keep their
  explicit effort, so nothing to change now. Recheck when the first route moves.
