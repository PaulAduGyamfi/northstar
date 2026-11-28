# NS-289: Remove the regular-expression denial-of-service risk in htmlToText

Status: approved (autonomous lane, ADR-0016; parent #461, issue #484)
Requirements: SRC-001 (adding a job from a link), NFR-SEC-004 (untrusted text is data), RES-005
Rules that apply: `.claude/rules/gateways.md` (job sources), `.claude/rules/tests.md`.

## Why
`htmlToText` (`packages/sources/src/extraction.ts`) reads untrusted pages: links pasted to
`jobs add`, browser captures and feed items (`boards/text.ts`'s `cleanHtml`). Its regex chain was
super-linear on hostile input. It rescanned the rest of the page for every unclosed `<script>`
(`<(script|style|noscript)[\s\S]*?<\/\1>`), every `<` with no `>` after it (`<[^>]+>`) and every
unclosed `<li` (`<li[^>]*>`). A 2 MB page could stall the run that read it for minutes.

## Behavior
- `htmlToText` strips tags in the earlier chain's order, each step one forward pass:
  1. drop comments and script, style and noscript elements;
  2. turn `<br>` and closing block tags into line breaks (patterns that can't backtrack);
  3. turn `<li…>` into `- `;
  4. turn every other tag into a space.

  Each search starts at or after the current position, and a search that found nothing is
  remembered.
- Output on well-formed pages is unchanged, except comments (below):
  - script, style and noscript elements are dropped with their content (a space in their
    place);
  - `<br>` and closing `p`, `div`, `li`, `h1`–`h6`, `ul`, `ol`, `tr` and `section` tags are line
    breaks;
  - `<li…>` is `- `, and any other tag is a space;
  - an unclosed script, or a `<` with no `>` after it, stays text as before;
  - entities and whitespace are handled as before.
- Where output differs from the old chain: a comment now goes whole, from `<!--` to its own `-->`
  (an empty `<!-->` or `<!--->` closes at once). So a script commented out on a career page never
  reaches the text, and neither does a commented-out paragraph. With no `-->` ahead, it is read
  as before. Everything else matches the old chain, including stray `<` in text (`3 < 5`,
  `Team < 10<br>`) and a stray `<` before a script.

## Acceptance criteria
- [ ] A parity test: the new `htmlToText` equals the earlier regex chain (kept in the test) on
      well-formed pages.
- [ ] 50,000 unclosed `<script>` tags, 100,000 lone `<`, 50,000 unclosed `<li` and 50,000
      unclosed `<!--` each read in under a second. The old chain needs 3–6 s on a quiet machine;
      the new pass takes about 20 ms, so the bound holds on a loaded CI runner. 200,000-tag pages
      were too close to the bound there.
- [ ] The existing sources tests pass unchanged; no assertion loosened.

## Failure modes
None new: pure code.

## Observability
None (no I/O).

## Out of scope
`packages/inbox`'s own HTML handling (another agent's lane). `research/html-text.ts` (NS-283)
already scans linearly; sharing one stripper between them is possible later.

## Open questions
None.
