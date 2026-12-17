# NS-483: Cover-letter prompt v2, so a concrete resume line asks no follow-ups

Status: done (recorded 2026-12-17, 6/6 on Opus, $0.0554)
Parent: #1211 (NS-480) · Issue: #1219 · Requirements: none new (NS-390's route)
Rules that apply: ADR-0004 (provenance), ADR-0013 (evals), ADR-0076 (model tiers), AGENTS.md
"never loosen a threshold".

## Why
NS-480 recorded `cover-letter` on `claude-opus-5-5` for the first time: 3 of 6 against the
hand-written 6/6. Each of the three misses was a valid letter with no planted word in it. They
failed only because the model asked follow-up questions where the case expects none. In each
case the evidence is one resume line naming a concrete action with no result. Prompt v1 asks
whenever the evidence is missing "what they did **or** how it turned out", so by its own words
the model was right to ask. Paul chose option 3 on #1219: fix the prompt, not the cases.

## Behavior
1. `prompts/cover-letter/v2.md`: v1 with only the `followUps` section changed. Ask only when the
   evidence doesn't say what the person did themselves ("worked on", "helped with", no action of
   their own). A resume line naming a concrete action is enough, even with no result.
2. `COVER_LETTER_VERSION` is 2. v1 stays committed and locked; `prompts.lock.json` gains v2's hash.
3. All six cases and their expectations are unchanged. The old hand-written v1 fixtures are
   removed, since v2's requests have new keys.
4. Paul records once on Opus: `pnpm --filter evals eval cover-letter --record --update-baseline`
   (about $0.06, inside NS-480's $20 budget).
5. The route stays on `top` (ADR-0076 "Moves": Sonnet scored 2/6 on v1).

## Acceptance criteria
- [x] v2's real Opus recording passes 6 of 6. Below that, nothing is committed as the baseline,
      and Paul is told instead (the bar is never lowered).
- [x] v1 and the lock entry for v1 are unchanged.
- [x] No case expectation, grader or threshold changed (`git diff`).
- [x] `eval --all` passes in CI.

## Out of scope
Moving the route to another tier; changing cases; the drafting caller.
