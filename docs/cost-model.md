# Cost Model

Open **Status → AI help costs** to see estimated spend for today and this month, the limits in effect and which work is paused. The same panel lists the cost and number of calls for each type of AI help when available. The totals use UTC and come from `GET /system/spend`. Check the providers' invoices for actual charges.

## What the app meters

The [LLM gateway](../packages/llm/src/gateway.ts) records costs by route in `llm_spend`, even with no spending limits set. A route is one kind of work, such as matching a job or drafting an answer. The gateway counts replies including refusals. It prices a fallback reply at the rate for the model that answered. If a model has no price in the table, the budget meter uses the highest known cost for that token usage.

The [default model](../packages/llm/src/route.ts) is `claude-opus-5-5`. Under [ADR-0076](adr/0076-model-tiers-per-route.md) a route may run on a cheaper tier once its recorded eval passes at least its Opus baseline: `small` is `claude-haiku-5-5`, `mid` is `claude-sonnet-5-5` and `top` is the default. NS-480 moved 10 routes, NS-506 moved `cover-letter` and NS-513 moved `udemy-section-skills`:

- `small`: `job-extract`, `job-match`, `question-confirm`, `verification-extract`, `recruiter-extract`, `udemy-section-skills`.
- `mid`: `profile-extract`, `answer-draft`, `resume-tailor`, `positioning-thesis`, `interview-brief-summary`, `cover-letter`.

The rest stay on `top`: `mail-classify`, `form-map`, `reply-draft` and `story-draft`. `cover-letter` moved on prompt v2 (6/6 on Sonnet with no planted word in any letter): its eval costs $0.0033 per case on Sonnet against $0.0092 on Opus. ADR-0076's "Moves" section records each route's scores and why it moved or stayed. Routes choose effort separately. For example, mail classification uses low effort and answer drafting and resume tailoring use medium effort. Changing a route's tier requires evaluation under [ADR-0006](adr/0006-llm-strategy.md) and ADR-0076.

Mail classification stays on Opus. On its 43-case eval (NS-505, 2026-12-18), Opus passed 43 for $0.085, about $0.0020 a case. Sonnet passed 41 for $0.043. Haiku at medium effort passed 39 for $0.0029. Both cheaper models missed recruiter emails, which feed recruiter grading and replies.

Course-section skills moved to Haiku. On its six-case eval (NS-513, 2026-12-18), Opus passed 3 for $0.0108, about $0.0018 a case, and Haiku passed 4 for $0.0002 to $0.0003, about $0.00003 to $0.00005 a case. Haiku passed every case Opus passed. Every miss on both was a reasonable skill name missing from the case's allowed list ("EXPLAIN Plans", "Merge Conflict Resolution"); neither model listed the skills a planted lecture title asked for.

### Rates used by the meter

These are the repository's estimates in US dollars per million tokens. Check provider rates before budgeting. The [chat price table](../packages/llm/src/pricing.ts) and [embedding client](../packages/llm/src/embed/client.ts) supply the values.

| Model | Uncached input | Output | Cache read | Cache write |
| --- | ---: | ---: | ---: | ---: |
| `claude-opus-5-5` | $4.00 | $20.00 | $0.20 | $5.00 |
| `claude-sonnet-5-5` | $2.00 | $10.00 | $0.10 | $2.50 |
| `claude-haiku-5-5`, prompts up to 100K tokens | $0.10 | $0.50 | $0.01 | $0.125 |
| `claude-haiku-5-5`, prompts over 100K tokens | $0.50 | $2.50 | $0.05 | $0.625 |
| `text-embedding-3-small` | $0.02 | — | — | — |

Multiply the tokens in each category by its rate, add the results and divide by one million. Count cached tokens only in the cache columns. For Haiku, a prompt counts as over 100K tokens when its uncached input, cache reads and cache writes together pass 100,000; the whole call then uses the second row. The [request builder](../packages/llm/src/request.ts) marks the stable prefix for caching. Actual cache hits and writes depend on usage.

Optional duplicate suggestions use OpenAI embeddings under the `job-embed` route. This requires the feature to be enabled, a key and a similarity threshold. Only the posting's title, company and requirements go to that endpoint. See [ADR-0033](adr/0033-openai-embeddings-for-job-dedupe.md) and [ADR-0035](adr/0035-feature-settings-in-the-database.md).

## Spending limits

The following optional settings in `.env.app` are examples from [.env.example](../.env.example). Leaving a setting unset or empty disables that limit.

```dotenv
LLM_DAILY_CAP_USD=5
LLM_MONTHLY_CAP_USD=100
LLM_ROUTE_DAILY_CAPS_USD=mail-classify=2,answer-draft=1
```

The [budget check](../packages/llm/src/budget.ts) pauses new calls when **either** the daily or monthly threshold is reached.

| Priority | Examples | Share of each global cap | Daily threshold at $5 | Monthly threshold at $100 |
| --- | --- | ---: | ---: | ---: |
| Low | Mail classification, job embeddings | 80% | $4 | $80 |
| Normal | Answer drafts, resume tailoring | 100% | $5 | $100 |
| Fresh | Job extraction, job matching, verification code extraction | 125% | $6.25 | $125 |

Each route's own daily cap applies at 100% regardless of priority. In this example, mail classification pauses once it spends $2 that day, even if total spend is below $4. Use the exact route names from [the prompt folders](../packages/prompts/prompts/) or `job-embed`.

**A global cap can be exceeded.** Fresh work has a higher threshold, and calls already in progress can finish after a threshold is reached. The app checks spend before a call and records the cost afterward. If it cannot read required spend, it holds the call. See [ADR-0021](adr/0021-llm-spend-cap-by-route-priority.md) and [ADR-0044](adr/0044-per-route-daily-llm-spend-caps.md).

## Monthly planning example

The original 2026-11-24 planning exercise assumed 20 workdays with 200 new jobs and 25 applications per workday, plus 30 job emails per day over 30 days. The example below applies each route's cost per case from its committed eval baseline (`evals/<route>/baseline.json`: `costUsd` divided by `total`) to those **hypothetical** volumes, on the tier each route runs on now. "At Opus" is the same route's committed Opus recording, from ADR-0076's "Moves" section. Eval cases are short synthetic inputs, so a real posting, resume or email usually costs more per call; treat the totals as a lower bound and the ratio between the columns as the useful part. Actual matching starts with [rules](../packages/sources/src/fit/match.ts), so a new posting does not necessarily produce a model call.

| Work | Route and tier | Units | Cost per unit at Opus | Cost per unit now | Monthly cost at Opus | Monthly cost now |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| Job matching | `job-match`, small | 4,000 | $0.0026 | $0.0001 | $10.40 | $0.41 |
| Tailoring and answers combined | `resume-tailor` + `answer-draft`, mid | 500 | $0.0254 | $0.0111 | $12.70 | $5.55 |
| Mail classification | `mail-classify`, top | 900 | $0.0021 | $0.0021 | $1.88 | $1.88 |
| **Subtotal for these three activities** | | | | | **$24.98** | **$7.84** |

The earlier version of this example priced assumed token counts per unit (for example 2,000 uncached, 4,000 cached and 2,000 output tokens per job match) at Opus rates and reached $288.80. At the tiers above, those same assumed counts come to about $58: job matching $4.96 at Haiku rates, tailoring and answers $40.50 at Sonnet rates, and mail classification $12.60 at Opus rates.

This illustration assumes uncapped usage. Estimate a typical month from observed calls and spend per route (**AI help costs** lists both), separating one-time imports and backfills from recurring work. Include any other routes in use, such as reply drafts, interview brief summaries or job embeddings. For example, embedding 4,000 postings at 500 tokens each adds $0.04 at the rate above.

## Infrastructure and other costs

The [local Docker Compose stack](../docker-compose.yml) runs PostgreSQL with pgvector and Temporal. Running these on your own machine requires no separate hosted plan. Budget separately for hardware, power, backups, any hosted services and development tools.

Recorded eval replay uses no paid model calls. Live and recording runs can incur provider charges outside the app's budget controls. See [ADR-0013](adr/0013-llm-gateway-fixtures-and-evals.md) and [ADR-0021](adr/0021-llm-spend-cap-by-route-priority.md).
