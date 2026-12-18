# NS-504: Give the reply-draft and story-draft baselines their cost figures

Status: draft
Requirements: OBS-001 (cost gate, NS-362)
Rules that apply: ADR-0044, `.claude/rules/tests.md` (never loosen a threshold)

## Why
`evals/reply-draft/baseline.json` and `evals/story-draft/baseline.json` have no `inputTokens`,
`outputTokens` or `costUsd`, so CI's cost gate (NS-362) passes them on passes only.

## Behavior
Each baseline gains the token and cost totals a free replay of its committed fixtures reports
(`pnpm --filter evals eval <route>`). `passed`, `total`, `model`, `promptVersion` and `date` stay
as they are. No model is called.

## Acceptance criteria
- [ ] The committed fixtures carry usage (checked before any number is written).
- [ ] A replay of each route prints the same tokens and cost the baseline now holds, and passes
      against it.
- [ ] `eval --all` passes.

## Failure modes
If a fixture held no usage, nothing would be written and the PR would say so (the issue's rule).

## Observability
None: evals only.

## Out of scope
Re-recording fixtures, changing a route's model or prompt, or any threshold.

## Open questions
None.
