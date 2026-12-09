# NS-340: Refine Career DNA

Status: implemented
Requirements: UX-013, UX-019, UX-033, UX-040, DNA-001, DNA-004, DNA-006, DNA-008
Rules that apply: ADR-0009, ADR-0038, issue #661

## Why

Career DNA already has a chart and a strengths table. The report header, changes,
roles, and proof suggestions can be easier to tell apart while preserving the chart
and the written evidence beside it.

## Behavior

The report's title and summary sit beside the existing chart on wide screens and
above it on phones. Strengths remain a table. Changes, role links, and proof
suggestions keep their existing contents with clearer grouping.

## Acceptance criteria

- The report fits at 320 and 390 pixels in either theme, including a long role title.
- The same synthetic data is used for the 390 and 1280 pixel before and after captures.
- Keyboard links still take the reader from the chart to the corresponding table row.
- Current links, ordering, and empty or failed-read states stay intact.

## Failure modes

A report or directions failure keeps its existing retry state. A directions
failure does not hide a report that loaded.

## Observability

No new events or spans.

## Out of scope

Chart data and semantics, report calculations, and public publishing.
