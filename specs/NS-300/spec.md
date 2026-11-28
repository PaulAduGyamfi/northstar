# NS-300: The plain-words test reads a TypeScript generic's ">" as the end of a tag

Status: draft
Requirements: UX-013 (plain words, #493); issue #516, parent #494
Rules that apply: `.claude/rules/web.md` (Plain words), `.claude/rules/tests.md`

## Why
The banned-word test (`apps/web/src/plain-words.test.ts`, NS-292 slice 4) finds JSX text from a
`>` to the next `<`. A generic's closing `>` (`Array<Row>`) matches too, so plain code after a
generic can be read as visible text and fail the test on a word nobody sees. Agent 3 found it on
#498.

## Behavior
The JSX-text pass skips a `>` whose `<` sits directly after an identifier character (`Array<`,
`useState<`, `Map<`): that pair is a generic. A JSX tag's `<` follows whitespace or punctuation,
so tags are still read.

## Acceptance criteria
- [ ] `type Rows = Array<Row>\nexport default worker\n<p>Hi</p>` reads as `["Hi"]` (fails today).
- [ ] JSX right after a generic is still read: `const r = useState<Row>(x)\n<p>The worker</p>` flags "worker".
- [ ] Every existing self-test still passes, and the tree-wide check finds nothing.

## Failure modes
None at run time: test-only code.

## Observability
None: test-only code.

## Out of scope
Any page copy, the banned list, the other extractor passes.

## Open questions
None.
