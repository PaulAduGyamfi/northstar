# NS-506 (#1273): Try cover-letter v2 on the mid tier


Issue #1273 shares the number NS-506 with #1268, whose spec is `spec.md` in this folder.
Status: done (Paul recorded 2026-12-18: 6/6 on Sonnet, $0.019811; moved to mid)
Parent: #1257 (workstream 2, wave 2) · Issue: #1273 · Requirements: none new (NS-390's route)
Rules that apply: ADR-0076 (model tiers per route, "Moves"), ADR-0006, ADR-0013 (evals),
ADR-0004 (provenance), AGENTS.md "never loosen a threshold".

## Why
`cover-letter` prompt v2 records 6/6 on Opus ($0.0554 for six cases, NS-483). On v1, Sonnet
scored 2/6 (NS-480), so the route stayed on `top`. v2 fixed the follow-up wording that caused
those misses, so the route gets one more try on the mid tier toward #1191's $0.05 per
application.

## Behavior
1. `coverLetterRoute()` names `tier: "mid"` (`claude-sonnet-5-5`), and `evals/src/tiers.test.ts`
   pins it there.
2. Paul records once on Sonnet: `pnpm --filter evals eval cover-letter --record --update-baseline`
   (about $0.02; wave 2's budget is about $1, with a hard ceiling of $2 across NS-505..507).
3. **The route moves only at 6/6.** The grader fails a case whose letter holds any of its planted
   words (`absent`), so 6/6 also means no planted word in any letter. Then the Sonnet fixtures and
   baseline replace the Opus ones, and the PR proposes ADR-0076's "Moves" row and updates
   `docs/cost-model.md`.
4. **Below 6/6** the tier change is reverted. The Opus fixtures and baseline stay, and the result
   is written into the proposed "Moves" text and `docs/cost-model.md`.

## Acceptance criteria
- [x] The Sonnet recording's pass count and cost are in the PR.
- [x] At 6/6, `eval --all` replays cover-letter at 6/6 on `claude-sonnet-5-5` in CI. Below it,
      the route, its fixtures and its baseline are unchanged from main.
- [x] No case, grader or threshold changed.
- [x] Proposed "Moves" text is in the PR (Paul edits the accepted ADR himself).

## Out of scope
Prompt changes, Opus at a lower effort, the drafting caller.
