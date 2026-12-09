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
`readTitle` (`boards/feed.ts`) reads, besides "Role at Company" and "Company: Role":

- "Company - Role" (a spaced hyphen, en dash or em dash, appearing exactly once);
- "Role (Company)" (one parenthesis at the end, whose text isn't a work mode, terms, a level,
  "m/f/d"-style marks, a number or a list);
- "Company is hiring a Role" (also "an Role", "is hiring Role");
- "Role | Company" and "Role | Company | Place" (two or three fields; the place is not stored,
  feeds keep no place).

The rule stays the same: a title is read only when exactly one shape fits it with a role on the
role side (`ROLE`) and a usable, non-role company. Two fits, or none, leave the item's title (when
it names a role) and no company: a draft.

`readHead` (`boards/hn.ts`) reads a first line with no `|` by spaced dashes (" - ", " – ", " — "),
else by " / ", with the same field rules as the `|` form. A line with a `|` reads exactly as
before.

## Acceptance criteria
- [ ] Each new shape has a test with a synthetic title (`Acme`, `Globex`).
- [ ] Every existing `readTitle` and `readHead` test passes unchanged.
- [ ] Ambiguous titles (two shapes fit) and lookalikes ("Engineer (Remote)", "Engineer (Contract)",
  "Acme - Engineer - Remote" with two dashes) stay drafts.
- [ ] Lint, typecheck and tests pass in `packages/sources`.

## Failure modes
No new dependency or request. A title read wrongly is a visible job Paul can correct with
`jobs set`; the shapes stay narrow so a doubtful one is a draft instead.

## Observability
None new: the poll's existing counts and spans are unchanged.

## Out of scope
A model reading titles; storing a feed item's place; any other board.

## Open questions
- "Role (Company)" can't tell a one-word city from a company ("Engineer (Berlin)"). It refuses
  work modes, terms, levels, numbers and lists, and accepts the rest; Paul can correct a wrong one.
