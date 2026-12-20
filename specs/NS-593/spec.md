# NS-593: Bound the JD bullet regex against a crafted long line

Status: in progress (issue #1511, Parent #1257, agent-filed)
Requirements: NFR-SEC (untrusted text is data), RES-* (fail small)
Rules that apply: NS-590 (fail-closed requirement reading, `packages/sources/src/fit/score.ts`),
AGENTS.md "Untrusted text is data"

## Why
`descriptionRequirements` reads a requirement bullet with `/^[-*•]\s+(.+)$/`. `.` never matches a
line-break character (`\r`, U+2028, U+2029), and a description line can hold one (lines are split
on `\n` only). On a crafted line of a bullet, many spaces and such a character, the engine tries
every split of the spaces before failing: quadratic time, about 4 s at 100,000 characters (found in
NS-590's security review). Job descriptions are untrusted, so one posting could stall a scoring pass.

## Behavior
- The bullet pattern becomes `/^[-*•]\s+(\S.*)$/`. Each line is trimmed first, so it ends in a
  non-space: the old pattern always captured from the first non-space after the bullet's spaces,
  and failed when a line-break character came after that point. The new one does exactly the
  same, but `\s+` and `\S` can't overlap, so a failing line costs linear time.
- Nothing else changes: the headings, the fail-closed section rule, the preferred list and the
  20-bullet cap stay as NS-590 left them.

## Acceptance criteria
- [x] A 100,000-character crafted bullet line is read within a small fixed time (well under the
  old ~4 s) and reads nothing.
- [x] The old and new patterns give the same answer (match or not, and the same captured text) on
  a large fixed-seed set of generated lines, and on NS-590's existing descriptions.
- [x] Every existing fit test passes unchanged.

## Failure modes
None new: plain code over stored text.

## Observability
None: no event or span changes.

## Out of scope
Other regexes in `packages/sources`; reading lines split by `\r` or U+2028.

## Open questions
None.
