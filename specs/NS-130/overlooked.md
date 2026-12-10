# NS-130 slice 15: strengths your resume doesn't show yet (DNA-005, detection only)

Status: in progress (autonomous lane, ADR-0016)
Issue: #54
Requirements: DNA-005 (overlooked strengths flow to the resume), DNA-001 (every line cites evidence)
Rules that apply: ADR-0016, ADR-0018 (session sign-in), AGENTS.md (`apps/api` endpoint pattern),
`.claude/rules/web.md` (the Career DNA page shows scores and counts only)

## Why
Since slice 7 Paul's LinkedIn export and personal site lines count toward his Career DNA. A line
that backs a strength but isn't on his resume is a strength the resume overlooks. DNA-005 asks
Northstar to point those out. The Profile Grade (GRD-001/002) that DNA-005 also hands off to doesn't
exist yet, and the LinkedIn headline isn't imported, so this slice only finds and counts them.

## Behavior
- `overlookedStrengths` (`packages/profile`, `career-dna/overlooked.ts`, plain code): for each
  dimension of the newest stored report that has a band (not `not_enough`), it counts the atoms the
  dimension cites that are LinkedIn or site atoms of the current imports whose line (case and
  spacing aside, `lineKey`, now shared with `store.ts`) is not a line of the current resume
  import. It answers `{ key, band, linkedin, site }` per dimension with at least one, in report
  order. An atom id that is neither a current LinkedIn nor site atom counts nowhere.
- `GET /career-dna/overlooked` (`apps/api`, `career-overlooked.ts`, session only, read-only, no
  migration, no model): reads the newest report, the LinkedIn and site atoms and the resume's
  lines through ports wired in `bin.ts`, and answers `{ strengths: [{ key, label, band, linkedin,
  site }] }`: counts only, never an atom id or line. No report: `{ strengths: [] }`. A dimension
  the rubric no longer names is left out. A failed read answers `503 unavailable`.
- The Career DNA page adds "Strengths your resume doesn't show yet", read apart so it fails
  alone (`Unreadable`), with a link to Settings → Your resume. Its words are in
  `apps/web/src/career-overlooked.ts`. Nothing shows while there is no report; an empty list says no
  LinkedIn or website strength was found that the resume leaves out (hedged: it may also mean
  nothing was imported, or a report not yet rebuilt after an import).

## Decisions made without Paul
- Counts only, no line text on the page: the page's rule (web.md) is scores and counts only.
  Paul's own lines stay in his LinkedIn export and site file, where he can find them.
- Stories don't count: a story is Paul's interview answers, not a line a resume could copy.
- "Well-evidenced" means the dimension has a band (low or better), as the report shows it.

## Acceptance criteria
- [x] A LinkedIn line not on the resume counts under the dimension citing it; the same line on the
      resume (other case or spacing) doesn't; an unknown id counts nowhere; a `not_enough`
      dimension is left out (profile tests).
- [x] 401 without a session; no report gives `[]`; the answer has no id or line; a throwing
      reader gives 503 (API tests).
- [x] The section words each count, says the resume covers them when empty, and passes the plain
      words and readability tests (web tests).

## Remaining (on #54)
Profile Grade (GRD-001/002) needs Paul's design; LinkedIn headline import not stored.
