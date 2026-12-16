# NS-424: no tailored resume goes out broken

Status: slice 1 merged (#1016); slice 3 in review
Requirements: TLR-001, TLR-004, TLR-005, DX-011
Rules that apply: ADR-0004 (provenance), ADR-0020 (PDF and DOCX), ADR-0050 (the built-in rule),
`.claude/rules/db.md`, `.claude/rules/tests.md`

## Why

Paul's audit of 2026-12-10 (#1010, parent #794) found ways a tailored resume can go out broken
and unseen, even under the built-in "Your profile only" rule:

- A name or line outside Helvetica's WinAnsi set prints as "?". "Łukasz" becomes "?ukasz".
- A page over its budget is still saved.
- The ATS re-parse check is stored but never acted on.
- The one-page trim can leave the current role with no lines.
- The reword check sees new words, not changed meaning.

## Behavior, by slice

1. **Refuse a broken page, keep the current role.**
   - `tailorForJob` refuses a page as `invalid` (nothing saved, the refusal recorded as for
     NS-403) when the PDF holds a character its font can't show, takes more pages than its
     budget, or fails its own re-parse check (`ats.pass`). Every caller already treats `invalid`
     as "not sent": the worker's `invalid_resume`, the CLI, and the API's resume choices.
   - The deterministic tailor drops lines in tiers:
     - first, lines outside each role's top two;
     - then each role's second line;
     - then each role's first line.

     Within a tier, past roles go before the current one, and Paul's kept lines go last. So
     every role keeps a line as long as the budget allows.
2. **A Unicode font.** The PDF embeds a font subset (`@pdf-lib/fontkit`, Paul's blanket yes for
   this issue, an exact version at least 14 days old), so names and lines outside WinAnsi print
   as written.
3. **The reword check.**
   - A reworded line keeps its atom's own verb, agent words (assisted, helped, supported,
     co-…) and negations.
   - Any "from N to M" pair stays a pair.
   - The To approve badge says what is checked: "Reworded by Claude: facts and numbers checked,
     so read its meaning yourself".
4. **Render fixes.**
   - A past role with no end date never reads as a single month.
   - Roles go newest first.
   - Wrapped bullet lines are indented.
   - Skills nobody asked for are capped.
   - `checkEmploymentFacts` runs before saving when Paul has an official record.

## Acceptance criteria

- [ ] Slice 1: a page whose PDF would print "?" for a character, a page over its budget and a
  page whose PDF fails the re-parse check are each `invalid`, save nothing and record a refusal.
- [ ] Slice 1: with a one-line budget, the current role keeps its line before an older role does.
- [ ] Slice 2: "Łukasz Nowak" reads back from the PDF as written.
- [ ] Slice 3: "Assisted engineers who designed X" reworded as "Designed X" is refused, and so is
  "from 400 ms to 200 ms" reworded as "to 200 ms".
- [ ] Slice 4: each render fix has a test.

## Failure modes

- A refused page stops the package with `invalid_resume` (NS-403), visibly on the application's
  page. Paul can change the page through "Change what goes on it" (NS-413), which works even after
  a refusal.
- Before slice 2, a name outside WinAnsi refuses every page. That is visible, and it is safer than
  sending "?ukasz".

## Observability

- No new event. A refused page is the existing `resume.tailor_refused` (ids and counts).
- The CLI prints each problem without resume text.

## Out of scope

- Cover letter PDFs (they share `encodable`; a later slice may hold them to the same rule).
- The DOCX, which already keeps Unicode.

## Open questions

- Refuse or route to Paul? The issue allows either. This spec refuses: one path, and no Gate
  change.

## Remaining work for #1010

Use the licensed Noto Sans subsets for generated PDFs. Sort dated roles newest first,
distinguish an unknown end from current employment, indent continuation lines and limit
generated skills. Compare stated work history with saved employment facts before saving.
Preserve original PDF and DOCX layouts. Verify with synthetic names, dates and mismatches.
