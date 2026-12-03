# NS-290: Remove the regular-expression denial-of-service risk in cleanLine on feed titles

Status: approved (autonomous lane, ADR-0016; parent #484 → #461, issue #485)
Requirements: SRC-001, NFR-SEC-004 (untrusted text is data), RES-005
Rules that apply: `.claude/rules/gateways.md` (job sources), `.claude/rules/tests.md`.

## Why
`cleanLine` (`packages/sources/src/boards/text.ts`) cleans untrusted one-line fields, such as RSS and
Atom item titles (`boards/feed.ts`). It ran `text.replace(/<[^>]*>/g, " ")` before any length cap.
Every `<` with no `>` after it made the pattern scan to the end of the text, so a run of lone `<`
cost time proportional to its length squared. 50,000 took about 1.1 s, and a title near the
fetcher's 2 MB limit would stall the poll pass for minutes.

## Behavior
- `cleanLine` strips tags in one forward pass (`stripLineTags`). Each `<` up to its first `>`
  becomes a space. Each search starts where the last one stopped, and the first `<` with no `>`
  after it ends the pass, so no part of the text is scanned twice.
- The output is exactly the old regex's:
  - a `<` with no `>` after it stays text, and so does everything after it;
  - `<>` is a tag, as `<[^>]*>` matches it;
  - a `<` inside a tag belongs to that tag.
- Entity decoding, invisible-character stripping and whitespace folding are unchanged and in the
  same order.

## Acceptance criteria
- [ ] A parity test: the new `cleanLine` equals the old regex form (kept in the test) on titles
      with tags, `<>`, nested `<`, stray `<` and entities.
- [ ] 500,000 lone `<` in a title finish in well under a second. The old form takes minutes.
- [ ] The existing `boards` tests pass unchanged.

## Failure modes
None new: pure code.

## Observability
None (no I/O).

## Out of scope
A length cap before stripping: the forward pass is linear, so a cap isn't needed for time, and
fields are already capped by `usable` and `MAX_FIELD` after cleaning.

## Open questions
None.
