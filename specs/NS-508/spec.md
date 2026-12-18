# NS-508: Compare the added value of a job source offline

Status: local review
Requirements: SRC-006, SRC-012, SRC-015, NFR-TOS-001
Rules that apply: ADR-0003, synthetic tests, provider terms review

## Why
A large feed can consist mainly of reposts or jobs already in Northstar. Before buying
access, measure how many additional relevant openings a source actually contributes.

## Behavior
Compare two snapshots captured at a common cutoff against an independent reference set.
Report duplicate rows, coverage of relevant openings, posting age and incremental yield.
Only use anonymized keys and dates. Use the existing alert window for the freshest jobs.

## Acceptance criteria
- [x] The bundled sample runs offline and covers an overlap, duplicates and unknown dates.
- [x] Count each relevant opening once, including at boundaries and with missing dates.
- [x] Invalid or inconsistent input fails without echoing records. No network or model calls.
- [x] Document how to compare a permitted private snapshot and interpret the report.

## Failure modes
A missing sample, duplicate reference key or unmatched key stops the comparison.
If there is no denominator report an unavailable rate.

## Observability
The eval prints aggregate counts and rates only.

## Out of scope
Vendor selection, source polling, live labels, application routing or automatic merging.

## Open questions
None. Reference quality and permission to evaluate a provider remain operator responsibilities.
