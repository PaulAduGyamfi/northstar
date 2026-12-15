# Live job alerts and company links

Status: implemented
Requirements: SRC-002, SRC-004–006, SRC-010, SRC-013, INB-001–002
Rules that apply: ADR-0003, ADR-0040, ADR-0063, .claude/rules/web.md

## Why
Someone checking 399 emails should be able to open early results and reach
the employer's job page without leaving the normal job list.

## Behavior
Use the existing two-second scan status read while the tab is visible. A count
of distinct saved listings makes it possible to open Recent from the radar.
Interleave recent alerts with ranked matches before taking each 25-row page.
Keep the current rows interactive during refresh and retry failed reads.
A manual scan matches saved cards as it goes and checks the latest board
snapshot again at the end.

## Acceptance criteria
- [x] The first saved listings are readable before all 399 messages have been checked.
- [x] The count reflects the signed-in candidate’s distinct recent listings.
- [x] Unchanged progress avoids repeated page reads. Slow reads coalesce.
- [x] Jobs found for you contains alerts and graded jobs without duplicate employer rows.
- [x] An alert alone has no score, queue button or LinkedIn destination.
- [x] A direct company URL or LinkedIn safety link can be saved with an alert.
- [x] Explicit extension captures use the visible company action when unambiguous.
- [x] Mobile and desktop keep pagination, focus and form input through refreshes.

## Failure modes
Leave existing rows visible on a transient page error. A count failure or a
failed early match must not interrupt email import. Keep Gmail data separate
from user-supplied links. Skip ambiguous destinations and never crawl LinkedIn.

## Operations
Migration 0177 adds an optional employer URL. Apply migrations with the
normal startup flow and reload the rebuilt unpacked extension. Only fixed
states and counts pass through the status route. Use synthetic fixtures in
tests. Pause Google reads or job feeds to stop imports.

## Out of scope
No additional Google permissions, scoring changes or automatic applications.

## Open questions
None.
