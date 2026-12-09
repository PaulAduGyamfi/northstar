# NS-364: Feed titles never take a place name as the company

Status: in progress
Requirements: SRC-002 (watched sources)
Rules that apply: ADR-0003, `.claude/rules/gateways.md` (feed text is untrusted, read by plain
code only; a title that doesn't fit stays a draft). Issue: #741 (agent-filed, Parent: #725).

## Why
Since NS-363 a feed item titled "Role | Company | Place" reads its second field as the company,
and "Company - Role" reads the part before the dash. When that part is a place ("Backend Engineer
| London | Remote", "Berlin - Backend Engineer"), Northstar saves the place as the company. A wrong
company is worse than a draft.

## Behavior
- `boards/text.ts` gains `isKnownPlace(field)`: true when the whole field, trimmed and compared
  without case, is on a fixed list. The list holds major cities, countries, US states and their
  two-letter codes, and common short forms and regions ("NYC", "SF", "Bay Area", "EMEA").
- In `readTitle` (`boards/feed.ts`), the newer forms ("Company - Role", "Company is hiring a Role",
  "Role | Company | Place") refuse a company field that is a known place. The item stays a draft
  with its title, as for any other title that doesn't fit.
- The match is on the whole field, never a word inside it, so "Boston Dynamics" or "Berlin Brands
  Group" still read as companies.
- "Role at Company" and "Company: Role" read exactly as before (NS-363's rule: existing reads never
  change). HN lines are unchanged (out of scope for this ticket).

## Acceptance criteria
- [x] "Backend Engineer | London | Remote", "Berlin - Backend Engineer", "NYC - Backend Engineer"
  and "Germany is hiring a Backend Engineer" are drafts with no company.
- [x] "Backend Engineer | Boston Dynamics | Boston" and "Berlin Brands Group - Backend Engineer"
  still read their company.
- [x] Every existing `readTitle` and `readHead` test passes unchanged.
- [x] Lint, typecheck and tests pass in `packages/sources`.

## Failure modes
None new: plain code over a fixed list. A place the list lacks still reads as a company (as
before, fixable with `jobs set`); a company whose whole name is on the list becomes a draft (the
safe side).

## Observability
None new.

## Out of scope
HN `readHead` (the orchestrator asked to keep this to the feed title reader); a full gazetteer.

## Decisions made without Paul
- Some list entries are also real company names ("Phoenix", "Global", "Georgia", "Portland",
  two-letter codes such as "CO"). A company whose whole name is one of them now stays a draft:
  the safe side, fixable with `jobs set` or "Add its title and company" in Jobs.
- A fixed, short list rather than a gazetteer: it covers the shapes job feeds use and stays
  readable; a missing place behaves as before this ticket.
