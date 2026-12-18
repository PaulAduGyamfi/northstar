# NS-507: Show this month's estimated AI cost per submitted application

Status: local review
Requirements: RES-009, OBS-003
Rules that apply: ADR-0021, ADR-0076 §8, ADR-0058, web and test rules

## Why
Daily and monthly totals do not show the cost of getting an application out. A monthly
average can guide the model budget without attributing a particular call to a job.

## Behavior
On Status, divide this UTC month's recorded spending by distinct applications that
entered submitted in that window. Include submissions made by hand. Show the sample
size and separate setup and duplicate detection when assessing ongoing model cost.
Keep the existing budget limits and pauses independent of the estimate.

## Acceptance criteria
- [x] Count by submission time, including later stages, never by creation time.
- [x] Keep history private. Only an aggregate count leaves the session endpoint.
- [x] Distinguish incomplete history, no submissions and fewer than 20 submissions.
- [x] Show estimates and the five-cent goal from 20 submissions. Preserve raw totals.

## Failure modes
If a read fails, the history could be truncated or concurrent activity makes totals
disagree, withhold the affected estimate. Existing spending and limits stay visible
when their own read succeeds.

## Observability
Use the existing metering and history reads. No new writes or personal logs.

## Out of scope
Changes to submission, pricing, limits, the database and model selection.

## Open questions
None. The estimate is a ratio across the month, including search costs.
