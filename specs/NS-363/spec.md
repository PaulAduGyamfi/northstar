# NS-363: more feed and HN title patterns

Status: in progress
Requirements: SRC-002 (watched sources), SRC-006 (dedupe stays on the same fields)
Rules that apply: ADR-0003, `.claude/rules/gateways.md` (feed and HN text is untrusted, read by
plain code only, a line that doesn't fit stays a draft). Parent: #493.

## Why
Feed items and HN "Who is hiring?" comments that don't use the two or three shapes Northstar reads
today are saved as drafts, so Paul has to fill in the title and company himself. Many of them use
other plain shapes. Reading more shapes, still by plain code and still refusing anything that
could be read two ways, turns more of them into ready jobs.

## Behavior
`readTitle` (`boards/feed.ts`) reads "Role at Company" and "Company: Role" first, exactly as
before: one fit is read, two are a draft. Only when neither fits does it try, since NS-363:

- "Company - Role" (a spaced hyphen, en dash or em dash, appearing exactly once);
- "Company is hiring a Role" (also "an Role", "is hiring Role");
- "Role | Company | Place" (exactly three fields; the place is not stored, feeds keep no place).

Among these too exactly one must fit, with a role on the role side (`ROLE`) and a usable,
non-role company that isn't a work mode, terms, a level, a number, a list or a sentence about
hiring ("We are hiring", "Who", a colon). Otherwise the item keeps its title (when it names a
role) and no company: a draft.

`readHead` (`boards/hn.ts`) reads a first line with no `|` by spaced dashes (" - ", " – ",
" — "), with the same field rules as the `|` form, plus: the company may not hold a work mode, a
sentence about hiring or a slash, and the role may not start with a lowercase letter (a sentence).
A line with a `|` reads exactly as before. A line is never split by " / ", which joins roles
("Backend / Frontend Engineer").

## Acceptance criteria
- [ ] Each new form has a test with a synthetic title (`Acme`, `Globex`).
- [ ] Every existing `readTitle` and `readHead` test passes unchanged, and titles the first two
  forms read mixed with the new separators read as on main.
- [ ] Lookalikes stay drafts: "Remote - Engineer", "We are hiring - Engineer", two dashes,
  "Senior Engineer | London", parentheses, HN prose lines.
- [ ] Lint, typecheck and tests pass in `packages/sources`.

## Failure modes
No new dependency or request. A title read wrongly is a visible job Paul can correct with
`jobs set`; the shapes stay narrow so a doubtful one is a draft instead.

## Observability
None new: the poll's existing counts and spans are unchanged.

## Out of scope
A model reading titles; storing a feed item's place; any other board.

## Decisions made without Paul
- "Role (Company)" from #725 is not read: team and skill words in brackets ("Engineer (Python)",
  "(Platform)", "(Backend)") are common and would become companies.
- "Role | Company" with two fields is not read: "Senior Engineer | London" is the commoner shape.
  Only "Role | Company | Place" is; a place in the second of three fields ("Engineer | London |
  Remote") still reads as the company, which Paul can correct with `jobs set`.
- HN lines are never split by " / ".
