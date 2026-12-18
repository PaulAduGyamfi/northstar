# NS-502: Fail CI when an LLM route skips the prompt store, eval set or tier pin

Status: draft
Requirements: parent #1257 (workstream 2)
Rules that apply: ADR-0006, ADR-0013 (prompts and evals), ADR-0076 (tiers), `.claude/rules/llm.md`

## Why
NS-501 found a route (`udemy-section-skills`) with an inline prompt, no eval set and no tier pin.
Nothing stopped it from merging. A test should stop the next one.

## Behavior
- `evals/src/route-governance.ts` (plain code) reads every `.ts`/`.tsx` source file under
  `packages/*/src` and `apps/*/src`, skipping tests, `test/` folders, `dist` and `packages/llm`
  (which defines the `Route` type). In each file it finds:
  - every route definition (`: Route<`, `satisfies Route<` or `as Route<`), with its name taken
    from the first `name: "…"` after it;
  - every inline prompt object (`prompt: { id: …`).
- `evals/src/route-governance.test.ts` fails, naming the file and the route, when a route:
  - has an inline prompt, or doesn't call `loadPrompt("<its name>", …)`;
  - has no folder in `packages/prompts/prompts/<name>/`;
  - has no `evals/<name>/cases.jsonl`, or isn't in the eval registry;
  - is missing from the tier pins.
- It also fails when a registered eval names no route the scan found, so the scan can't quietly
  find nothing.
- The tier pins move from `tiers.test.ts` to `evals/src/tier-pins.ts`, so both tests read one list.
  `tiers.test.ts` is otherwise unchanged.

## Acceptance criteria
- [ ] On today's repo the governance test passes and finds all 16 routes.
- [ ] Synthetic files show each failure names its file and route: inline prompt, no prompt
      folder, no eval folder, not registered, not pinned.
- [ ] `tiers.test.ts` still passes.

## Failure modes
A route written in a shape the scan doesn't read (no `Route<` annotation) is caught only if it has
an inline prompt object. The registry cross-check catches a scan that finds nothing.

## Observability
None (a test).

## Out of scope
A lint plugin; changing any route.

## Open questions
None.
