# NS-480: Re-record evals on cheaper model tiers within a $20 ceiling

Status: done (recordings 2026-12-17; results in ADR-0076 "Moves")
Requirements: RES-009 (spend caps), the SaaS target of at most $0.05 of model spend per
application (#1191).
Rules that apply: ADR-0006 (one default model; a cheaper tier needs an eval and an ADR amendment),
NS-475's ADR amending it (#1196), ADR-0013 (fixtures and evals), ADR-0016 (autonomous lane),
NS-362 (cost gate: `--record --update-baseline` in one run).
Blocked by: NS-475 (#1196). **No paid model call is made until #1196 is merged.**

## Why
Every route runs on the default model (`claude-opus-5-5`). NS-475 adds per-route tiers (small,
mid, top) and their prices. A route may move to a cheaper tier only once its eval, re-recorded on
that tier, scores at least its old baseline. Paul approved a one-time budget for those recordings:
a hard ceiling of **$20** of model spend in total (2026-12-17, relayed by the orchestrator).

## The free estimate (made before any paid call)

Method: for each route, sum the token usage recorded in its committed fixtures
(`evals/<route>/fixtures/*.json`, `response.usage`), and price it per tier in US cents per million
tokens:

| Tier | Model | Input | Output | Cache read | Cache write |
|---|---|---|---|---|---|
| top (default) | `claude-opus-5-5` | 400 | 2000 | 20 | 500 |
| mid | `claude-sonnet-5-5` | 200 | 1000 | 10 | 250 |
| small | `claude-haiku-5-5` (prompts ≤ 100K) | 10 | 50 | 1 | 12.5 |

All three rows are `packages/llm/src/pricing.ts` since NS-475 (#1204, ADR-0076), checked against
Anthropic's model table (cached 2026-11-03). Haiku's cache read is 0.1× its input. The draft of
this spec assumed 0.5 before NS-475 merged; the small-tier totals below moved by under a tenth of a
cent. No prompt here is near 100K tokens, so Haiku's long-prompt card doesn't apply.

Cost of one recording run per route, at each tier ("calls" is the number of fixtures):

| Route | Calls | Input | Output | Cache read | Cache write | Top | Mid | Small |
|---|---|---|---|---|---|---|---|---|
| mail-classify | 33 | 4,487 | 1,755 | 44,960 | 1,405 | $0.069 | $0.035 | $0.0017 |
| job-extract | 22 | 2,885 | 2,839 | 31,500 | 1,500 | $0.082 | $0.041 | $0.0021 |
| job-match | 5 | 809 | 223 | 3,980 | 995 | $0.013 | $0.007 | $0.0003 |
| question-confirm | 9 | 997 | 377 | 6,080 | 760 | $0.017 | $0.008 | $0.0004 |
| verification-extract | 5 | 774 | 45 | 2,900 | 725 | $0.008 | $0.004 | $0.0002 |
| recruiter-extract | 6 | 754 | 785 | 10,870 | 2,174 | $0.032 | $0.016 | $0.0008 |
| profile-extract | 8 | 1,454 | 3,435 | 23,944 | 0 | $0.079 | $0.040 | $0.0020 |
| answer-draft | 8 | 2,498 | 2,744 | 10,969 | 1,567 | $0.075 | $0.037 | $0.0019 |
| reply-draft | 6 | 2,068 | 872 | 10,055 | 2,011 | $0.038 | $0.019 | $0.0009 |
| resume-tailor | 5 | 3,744 | 2,712 | 7,304 | 1,826 | $0.080 | $0.040 | $0.0020 |
| story-draft | 8 | 3,206 | 3,575 | 14,288 | 0 | $0.087 | $0.044 | $0.0022 |
| positioning-thesis | 5 | 797 | 2,813 | 4,096 | 1,024 | $0.065 | $0.033 | $0.0016 |
| cover-letter | 6 | hand-written, no counts | | | | | | |
| form-map | 7 | hand-written, no counts | | | | | | |
| interview-brief-summary | 4 | hand-written, no counts | | | | | | |
| **All recorded routes** | | | | | | **$0.646** | **$0.323** | **$0.016** |

**Worst case.** A run on a new model starts with a cold cache. Pricing every cached token as a
cache write gives $1.47 (top), $0.73 (mid) and $0.04 (small) for all recorded routes. The three
hand-written routes have no token counts. Bounding each by the dearest recorded route's cost per
call ($0.011 at top) adds about $0.19 at top.

Recording every route once on every tier, cold cache, is under $2.50, well inside $20. The
ceiling still binds:
- after every route, the actual spend (from the run's own call records) is added up;
- before a route is recorded, it is skipped if its worst-case estimate would take the running total
  past $20.

## Behavior
1. Wait for #1196 (NS-475) to merge. Read its ADR's proposed tier per route and its `pricing.ts`
   rows. Check this table's small-tier prices against them.
2. Record only routes whose proposed tier differs from the default, highest-volume first:
   mail-classify, job-extract, job-match, question-confirm, then the drafting routes. Each route
   runs once, `pnpm --filter evals eval <route> --record --update-baseline`, under its new tier, so
   the baseline's cost and the fixtures come from the same run (NS-362).
3. A route keeps its cheaper tier only if its eval passes at least its old baseline's passes, read
   before the run. Otherwise its old fixtures and baseline are restored, it stays on the default,
   and NS-475's ADR table says so. No threshold is ever loosened.
4. After each route: add its actual spend to the running total, and stop before the next route if
   the total plus that route's worst case would pass $20. Report which routes are left.
5. Report the cost per application before and after, using NS-475's method.

## Acceptance criteria
- [x] No paid call before #1196 is merged: `git log` shows the first recorded fixture after it.
- [x] Each recorded route's `baseline.json` has `inputTokens`, `outputTokens` and `costUsd` from the
      same run as its fixtures.
- [x] Every route left on a cheaper tier passes at least its old baseline (`eval --all` in CI).
- [x] The summed actual spend is stated in the PR and is under $20.
- [x] No eval threshold, assertion or `COST_RISE_LIMIT` changed (`git diff`).
- [x] The key is never printed, logged or committed. Only `.env.app`, or the environment's own
      variable, supplies it.

## Failure modes
- **The API holds a call back** (rate limit, overload): the route's run fails as a whole, and its
  old fixtures are kept. It is retried once. A second failure leaves it on the default and lists it
  as left.
- **The cheaper model refuses a case or answers badly:** the eval scores lower, so the route stays
  on the default (behavior 3).
- **Spend accounting:** the run's own call records are authoritative. If they can't be read, stop.

## Observability
`eval --record` prints per-run token totals and cost. These are summed in the PR, route by route.

## Out of scope
Changing a route's tier in production config beyond what NS-475 wired; prompt changes; any route
whose tier doesn't change; private (real-mail) evals.

## Open questions
- `AGENTS.md` lists `--record` as "Paul only". This run relies on Paul's budget approval relayed by
  the orchestrator on 2026-12-17 (#1211's body, written for him). The first paid command will go to
  Paul's permission prompt as usual; nothing routes around it.

## Results (2026-12-17)
See ADR-0076 "Moves" for each route's passes and cost. 10 routes moved; mail-classify, form-map,
reply-draft, story-draft and cover-letter stayed on `top`. The bar was each route's real Opus
replay, not its stored baseline (mail-classify's Opus fixtures replay at 33/33; Haiku scored 32). Spend: $0.421 of the $20 ceiling.

Cover-letter's real Opus run passed 3/6 against its hand-written 6/6, so its hand-written
fixtures and baseline stay until Paul decides (#1219). Its "Each recorded route's baseline"
criterion therefore holds for every route except cover-letter, by design.

**Cost per application (behavior 5).** The measured figure needs Paul's own `llm_spend` over a
window (ADR-0076 item 8). This repo can give only the projection of step 5, the eval's cost ratio
per route, new ÷ old, by group:
- per application: question-confirm 0.02, answer-draft 0.42, resume-tailor 0.45; form-map and
  cover-letter unchanged (1.0);
- per email: recruiter-extract 0.03; mail-classify and reply-draft unchanged;
- per account step: verification-extract 0.03;
- per job found: job-extract 0.03, job-match 0.04;
- one-off setup: profile-extract 0.55, positioning-thesis 0.21; story-draft unchanged;
- interview prep: interview-brief-summary 0.44.

Scale each route's spend in a window by its ratio, then recompute step 3. A projection is not a
result: record the measured figure after a window on the new tiers.
