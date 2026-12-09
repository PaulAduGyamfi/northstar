# ADR-0044 — Per-route daily LLM spend caps (amends ADR-0021)

**Status:** Accepted (Paul, 2026-12-09: "I accept that too", in chat with the orchestrator) · **Date:** 2026-12-09

## Context
ADR-0021 caps LLM spend per day and month for all routes together. Each route priority
may reach its own share of those caps: 80 % for low, 100 % for normal, 125 % for fresh.
One busy route can still use the whole day's money before the others run. One example is
`mail-classify` on a large inbox. Another is `answer-draft` when many packages stop at once.
RES-009 asks for spend caps, and NS-362 (issue #724) asks for per-route budgets. Status's
"AI help costs" card showed totals only, so Paul couldn't see which route spent the money.

## Decision
- **Setting.** `LLM_ROUTE_DAILY_CAPS_USD` is optional. Its value is `route=dollars` pairs
  split by commas, like `mail-classify=2,answer-draft=1`. `loadLlmBudget` reads it into
  `LlmBudget.routeDailyUsd`.
  - A route name has the same shape as `llm_spend`'s route names.
  - Each route may appear once. Each amount is a positive amount of dollars, as for the
    global caps.
  - There are at most 32 pairs.
  - A bad value stops the entry point. The error names the setting, never its value.
  - Unset or empty means no route caps.
- **Rule.** `spendHold` (`packages/llm/src/budget.ts`) decides whether a call is held back:
  - The global caps come first, by priority, exactly as ADR-0021 says.
  - Then the route's own cap. It holds when the route's spend today reaches 100 % of that
    cap, whatever the route's priority: it is that route's own limit, not a share of
    everyone's. The `HeldBack` reason is `budget`, `route_daily`.
  - A day is UTC, as in ADR-0021.
  - Lookups use `Object.hasOwn`, so names like `constructor` match nothing.
- **Meter.** `SpendMeter` gains an optional `routeSpentToday(route)`.
  - `dbSpendMeter` gives it, through `readRouteSpendToday` (`packages/db`, no migration).
  - A route with its own cap whose meter lacks it, or whose read throws, is held back as
    `unknown` (fail safe).
  - A route without its own cap never reads its own spend.
- **Where.** The chat gateway and the OpenAI embedding client use `spendHold` and `isCapped`.
  A new metered client must use them too. Every entry point that reads the global caps passes
  the new setting: the API, the worker and the funnel, profile and sources CLIs.
- **Visible.** `GET /system/spend` answers each route's calls and spend today and this month
  (`readLlmSpendByRoute`), its own cap and whether that cap holds it now. A route with a cap
  and no spend yet is listed too.
  - If the per-route read fails, the totals still show and `routes` is null.
  - The card then never says nothing is paused.
  - A held route is a paused line in words. An unknown route reads "Other AI help".

## Alternatives considered
- **A monthly cap per route.** The day is what runs hot. It can be added later beside this one.
- **Priority shares for a route's own cap (80/100/125 %).** The cap already belongs to one
  route, so a second share of it would only confuse the number Paul set.
- **Checking route names against a list of known routes.** `packages/llm` doesn't know every
  route; routes live in their own packages. A misspelt name caps nothing, and the card shows
  it as "Other AI help" with its limit (open question below).

## Consequences
- Paul can cap one route without starving the others, and can see each route's spend.
- The same overshoot as ADR-0021 applies: spend is read before a call and recorded after it.
  Calls to one route running at the same time can each pass just under its cap. The overshoot
  is at most one call's cost per call running at once.
- A capped route costs one more small read of `llm_spend` per call.
- Open question: whether to warn at start about a route name no route uses (the key only).
