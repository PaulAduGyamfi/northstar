# NS-509: Show search diagnostics in the app

Status: in progress
Requirements: DX-003, DX-004, DX-005, DX-013
Rules that apply: `.claude/rules/web.md` (plain words, no job sources, Daylight), `.claude/rules/api.md`,
`docs/requirements/13-search-diagnostics.md`

## Why
Parent #1257. `packages/funnel`'s funnel report (`report.ts`) and hypothesis board
(`hypotheses.ts`) are written and tested, but only the `funnel report` and `funnel hypotheses`
commands show them. The app's metrics page lumps screens and onsites together and says nothing
about rejection timing, hypotheses or channels.

## Behavior
Two PRs.

1. **API.** `GET /pipeline/diagnostics` (session only, the session's candidate). It reads the
   candidate's stored funnel messages and tracker rows and the latest facts check. It builds the
   records with `gmailRecords` and `mergeRecords` and the report with `buildReport` over the
   committed `funnel-baselines.json`, then judges the board with `judgeHypotheses`.
   - The answer is structured, never the CLI's wording:
     - the six stage counts;
     - each of the five steps (`n`, `k`, rate and Wilson interval, or null under `MIN_SAMPLE`;
       assumed baseline, status);
     - the leakiest step;
     - rejection latency (<24 h, 1–7 d, >7 d, never), the fast share, and `knockout` (the same
       rule as the CLI's call-out);
     - channels (cold, referral, outreach, recruiter inbound: applications and responses);
     - the board (id, status and a typed `basis` of codes and counts);
     - one top diagnosis (`summarize`'s order as codes: a hypothesis id, a step, or none).
   - `judgeHypotheses` gains a typed `basis` beside its CLI `evidence` string, so the web can word
     it without parsing text. The CLI output is unchanged.
   - A failed read answers 503.
2. **Page.** `/pipeline/metrics` adds:
   - the six-stage funnel, Applied → Responded → Recruiter screen → Technical → Onsite → Offer,
     with Wilson intervals and "Too few yet (fewer than 20)";
   - rejection timing, with the knockout note when the fast share is 30% or more;
   - the hypothesis board (supported, weakened, untested), with evidence and the next test;
   - channels;
   - the top diagnosis.
   All of it is in plain words, read separately so it fails alone.

## Acceptance criteria
- [ ] `apps/api` tests: diagnostics is session only, scoped to the session's candidate, structured,
  503 on a failed read.
- [ ] `packages/funnel` tests: each hypothesis carries a `basis` matching its evidence; the CLI
  lines are unchanged; the diagnosis codes follow `summarize`'s order.
- [ ] `apps/web` tests: the section's words pass `plain-words`, `readability` and `no-sources`;
  thin steps read "Too few yet (fewer than 20)"; knockout note only at 30% or more with enough data.

## Failure modes
A read that fails gives 503, and the page shows `Unreadable` for this section alone. No data
yields zero counts and "Too few yet" everywhere, never a made-up rate.

## Observability
The `api.request` span only (read-only, no event).

## Out of scope
Changing the funnel's rules, thresholds or baselines; Northstar's own application metrics
(unchanged); the backfill.

## Open questions
None.
