# NS-501: Move the Udemy skills prompt into the prompt store and give it an eval set

Status: built
Requirements: GRW-005 (growth progress evidence); parent #1257
Rules that apply: ADR-0006, ADR-0013 (prompts and evals), ADR-0016 item 8 (hand-written
fixtures), ADR-0076 (tiers), `.claude/rules/llm.md`

## Why
The `udemy-section-skills` route keeps its prompt as an inline string in `apps/api`. It has no
versioned prompt file and no eval set, so a change to its wording or model can't be checked.
Every other route has both.

## Behavior
- The prompt moves word for word to `packages/prompts/prompts/udemy-section-skills/v1.md`,
  locked in `prompts.lock.json`. The route reads it with `loadPrompt`.
- The route definition moves to `packages/profile/src/udemy-skills-route.ts`. `evals` and
  `apps/api` both depend on `@northstar/profile` already, so no new dependency is needed.
  `apps/api` keeps `extractSectionSkills` and imports the route from there.
- The request is unchanged, apart from the prompt file's trailing newline. That includes the
  prompt also being sent as the stable block.
- `evals/udemy-section-skills/` has synthetic cases and hand-written fixtures (each marked
  `handWritten`), with a provisional baseline until Paul records real ones.
- The route stays on the default tier, and the tier test pins it to `claude-opus-5-5`.

## Acceptance criteria
- [ ] `loadPrompt("udemy-section-skills", 1)` returns the old text word for word (a test).
- [ ] `eval udemy-section-skills` replays at its baseline; `eval --all` stays green.
- [ ] The tier test lists the route on Opus.
- [ ] api tests for `extractSectionSkills` still pass.

## Failure modes
Unchanged. The model step stays optional; any failure falls back to the rules-only skills.

## Observability
Unchanged (`llm.call` span, `llm_spend` row under `udemy-section-skills`).

## Out of scope
The Haiku move (wave 2, after a real recording). Changing the prompt or the doubled stable block.

## Open questions
None.
