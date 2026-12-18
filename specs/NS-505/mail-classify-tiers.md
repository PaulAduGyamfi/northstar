# NS-505: Find the cheapest model that sorts email as well as Opus, with more recruiter cases

Status: done
Requirements: INB-003, RES-009 (spend per application)
Rules that apply: ADR-0006, ADR-0076 items 6–7 and "Moves", `.claude/rules/llm.md`

## Why
`mail-classify` sorts every job email, so it is the highest-volume route, and it stays on Opus:
Haiku scored 32/33 and missed `recruiter-inbound` (NS-480). The eval had only two recruiter cases,
too few to judge a cheaper model on the kind that feeds recruiter grading and replies.

## Behavior
1. `evals/mail-classify/cases.jsonl` gains 10 synthetic cases: 6 `recruiter_inbound` emails in
   varied wording (a call invited or not, an agency naming its client, a follow-up bump, a terse
   note, "I know you haven't applied") and 4 near misses that are not recruiter mail (a recruiter
   on a role Sam applied to, a booked recruiter call, a job board's "recruiters are looking", an
   agency newsletter). Invented companies, `example.com` addresses. No existing case changes.
2. Paul records Opus on the 43 cases with `--record --update-baseline`: the bar.
3. Paul records two trials, each on its own branch: (a) `tier: "small"` at `effort: "medium"`
   (`ns-505-small`), (b) `tier: "mid"` at today's `effort: "low"` (`ns-505-mid`).
4. The route moves to the cheapest trial that passes every case Opus passes, recruiter cases
   included; otherwise it stays on Opus. The moved route keeps only its new fixtures, and
   `evals/src/tiers.test.ts` pins its model.
5. The PR proposes the "Moves" row and spend for ADR-0076 (accepted, so Paul edits it), and
   `docs/cost-model.md` gets the per-case costs.

## Acceptance criteria
- [x] 10 new cases, 6 of them `recruiter_inbound`; the 33 old ones byte-for-byte unchanged.
- [x] A real Opus baseline on 43 cases.
- [x] Both trials recorded; the choice follows item 4.
- [x] `eval --all` passes on the merged branch; `tiers.test.ts` matches the route's model.
- [x] Spend recorded, under Paul's $2 ceiling for NS-505..507.

## Failure modes
A cheaper tier that misses any case Opus passes isn't taken. Haiku has no server-side fallback:
a refusal there is the existing `Refused` outcome, which sends the email to review.

## Observability
None new; `llm_spend` shows the route's model per call.

## Out of scope
Changing the prompt, the schema or any existing case; other routes.

## Open questions
None.

## Result (2026-12-18)
Paul recorded all three runs on his machine.

| Run | Passed | Tokens in / out | Cost |
|---|---|---|---|
| Opus (`top`, effort low) | 43/43 | 6,174 / 2,076 | $0.085043 |
| Haiku (`small`, effort medium) | 39/43 | 6,174 / 2,995 | $0.00288063 |
| Sonnet (`mid`, effort low) | 41/43 | 6,174 / 2,074 | $0.0425015 |

Haiku missed `recruiter-inbound`, `recruiter-inbound-call`, `recruiter-inbound-agency-named-client`
and `recruiter-inbound-bump`. Sonnet missed `recruiter-inbound` and `recruiter-inbound-bump`.
Neither matches Opus on every case, so `mail-classify` stays on Opus. Only `ns-505` (the cases
and the 43/43 Opus baseline) merges; the trial branches lowered their baselines and are not
merged. Spend for NS-505: $0.130 ($0.085043 + $0.00288063 + $0.0425015 = $0.13042513).
