# NS-513: Record the Udemy skills route and try the small tier

Status: waiting for Paul's recordings
Issue: #1274 (parent #1257, after NS-501 #1259)
Requirements: GRW-005 (growth progress evidence), RES-009 (spend per application)
Rules that apply: ADR-0006, ADR-0013, ADR-0016 item 8, ADR-0076 items 6–7 and "Moves",
`.claude/rules/llm.md`

## Why
NS-501 moved `udemy-section-skills` into the prompt store with six synthetic cases and
hand-written fixtures, so its 6/6 baseline is provisional. A real Opus recording sets the bar, and
the route is short and simple (a course section in, up to a few skill names out), so it is a
candidate for the small tier.

## Behavior
1. Paul records Opus on the six cases on branch `ns-513` with
   `pnpm --filter evals eval udemy-section-skills --record --update-baseline`. The recorded
   fixtures overwrite the hand-written ones (same request, same key), and the baseline becomes
   the real score. `handwritten.jsonl` stays, as for every other route NS-480 recorded.
2. Paul records one trial on branch `ns-513-small`: the route at `tier: "small"` with today's
   `effort: "low"`, `evals/src/tiers.test.ts` pinned to Haiku, and the hand-written fixtures
   removed so only Haiku's recordings remain.
3. The route moves to `small` only if Haiku passes every case Opus passes. Then `ns-513` takes the
   trial's route change, fixtures, baseline and pin. Otherwise the route stays on Opus, and the
   trial branch is not merged.
4. The PR proposes the ADR-0076 "Moves" text (the ADR is accepted, so Paul edits it), and
   `docs/cost-model.md` gets the per-case costs.

## Acceptance criteria
- [ ] A real Opus baseline on the six cases, with no `handWritten` fixture left.
- [ ] The Haiku trial recorded; the choice follows item 3.
- [ ] `eval --all` passes on the merged branch; `tiers.test.ts` matches the route's model.
- [ ] Spend recorded, inside wave 2's ceiling ($2).

## Failure modes
A cheaper tier that misses any case Opus passes isn't taken. Haiku has no server-side fallback: a
refusal there is a failed call, and the caller (`extractSectionSkills`) keeps the deterministic
rules' skills alone, as it does today on any failure.

## Observability
None new; `llm_spend` shows the route's model per call.

## Out of scope
Changing the prompt, the cases or the request (the doubled stable block NS-501 kept); other
routes; Opus at a lower effort (the route already runs at `low`).

## Open questions
None.
