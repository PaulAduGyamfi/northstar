# NS-340: Refine application metrics

Status: implemented
Requirements: UX-013, UX-019, UX-033, UX-040, DSH-002, DSH-004
Rules that apply: ADR-0009, ADR-0038, issue #661

## Why

The metrics route uses the same heading style as the rest of the app and
gives stage counts, timing, and replies clear sections.

## Behavior

The existing funnel, time in each stage, and reply breakdowns keep their
native lists and reading order. Their card headings name each region.

## Acceptance criteria

- The route fits at 320 and 390 pixels in both themes.
- Stage counts, percentages and confidence ranges, too-few counts, and
  missing timing values stay visible.
- The empty view, read recovery, sign-in, and existing navigation work as
  before.
- Comparison images use the same synthetic aggregates at 390 and 1280 pixels.

## Failure modes

The route retains the existing retry and sign-in views.

## Observability

No new events or spans.

## Out of scope

Changes to metric calculations, memberships, and other Pipeline routes.
