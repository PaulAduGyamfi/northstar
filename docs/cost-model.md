# Cost Model

Open **More → Status → AI help costs** to see estimated spend for today and this month, the limits in effect and which work is paused. The same panel lists the cost and number of calls for each type of AI help when available. The totals use UTC and come from `GET /system/spend`. Check the providers' invoices for actual charges.

## What the app meters

The [LLM gateway](../packages/llm/src/gateway.ts) records costs by route in `llm_spend`, even with no spending limits set. A route is one kind of work, such as matching a job or drafting an answer. The gateway counts replies including refusals. It prices a fallback reply at the rate for the model that answered. If a model has no price in the table, the budget meter uses the highest known cost for that token usage.

The [default model](../packages/llm/src/route.ts) is `claude-opus-5-5`. Routes choose effort separately. For example, mail classification uses low effort and answer drafting and resume tailoring use medium effort. A route may run on a cheaper tier (Haiku 5.5 or Sonnet 5.5) once its eval, re-recorded on that model, passes as many cases as Opus. Each move is recorded in [ADR-0076](adr/0076-model-tiers-per-route.md) "Moves".

Mail classification stays on Opus. On its 43-case eval (NS-505, 2026-12-18), Opus passed 43 for $0.085, about $0.0020 a case. Sonnet passed 41 for $0.043. Haiku at medium effort passed 39 for $0.0029. Both cheaper models missed recruiter emails, which feed recruiter grading and replies.

### Rates used by the meter

These are the repository's estimates in US dollars per million tokens. Check provider rates before budgeting. The [chat price table](../packages/llm/src/pricing.ts) and [embedding client](../packages/llm/src/embed/client.ts) supply the values.

| Model | Uncached input | Output | Cache read | Cache write |
| --- | ---: | ---: | ---: | ---: |
| `claude-opus-5-5` | $4.00 | $20.00 | $0.20 | $5.00 |
| `claude-sonnet-5-5` | $2.00 | $10.00 | $0.10 | $2.50 |
| `claude-haiku-5-5` (prompts up to 100K tokens) | $0.10 | $0.50 | $0.01 | $0.125 |
| `claude-haiku-5-5` (prompts over 100K tokens) | $0.50 | $2.50 | $0.05 | $0.625 |
| `text-embedding-3-small` | $0.02 | — | — | — |

Multiply the tokens in each category by its rate, add the results and divide by one million. Count cached tokens only in the cache columns. The [request builder](../packages/llm/src/request.ts) marks the stable prefix for caching. Actual cache hits and writes depend on usage.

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

The original 2026-11-24 planning exercise assumed 20 workdays with 200 new jobs and 25 applications per workday, plus 30 job emails per day over 30 days. The example below applies the repository's Opus rates to those **hypothetical** volumes. It assumes no cache writes, retries or extra drafting passes. Actual matching starts with [rules](../packages/sources/src/fit/match.ts), so a new posting does not necessarily produce a model call.

| Work | Uncached input / cache read / output tokens per unit | Units | Cost per unit | Monthly cost |
| --- | ---: | ---: | ---: | ---: |
| Job matching | 2,000 / 4,000 / 2,000 | 4,000 | $0.0488 | $195.20 |
| Tailoring and answers combined | 10,000 / 10,000 / 6,000 | 500 | $0.1620 | $81.00 |
| Mail classification | 2,000 / 0 / 300 | 900 | $0.0140 | $12.60 |
| **Subtotal for these three activities** | | | | **$288.80** |

This illustration assumes uncapped usage. Estimate a typical month from observed calls and spend per route, separating one-time imports and backfills from recurring work. Include any other routes in use, such as reply drafts, interview brief summaries or job embeddings. For example, embedding 4,000 postings at 500 tokens each adds $0.04 at the rate above.

## Infrastructure and other costs

The [local Docker Compose stack](../docker-compose.yml) runs PostgreSQL with pgvector and Temporal. Running these on your own machine requires no separate hosted plan. Budget separately for hardware, power, backups, any hosted services and development tools.

Recorded eval replay uses no paid model calls. Live and recording runs can incur provider charges outside the app's budget controls. See [ADR-0013](adr/0013-llm-gateway-fixtures-and-evals.md) and [ADR-0021](adr/0021-llm-spend-cap-by-route-priority.md).
