# NS-340: Refine Grow and the track editor

Status: implemented
Requirements: UX-013, UX-019, UX-032, UX-033, UX-040, GRW-001…007
Rules that apply: ADR-0009, ADR-0038, issue #661

## Why

Grow shows the time spent and progress on skills and projects. Its weekly plan,
check-in, progress cards and review benefit from clearer visual grouping. The
track editor uses the same presentation on the pages where people make changes.

## Behavior

Grow has a week header, a check-in card, a responsive grid of tracks, and a separate
review. Each track keeps its named progress meter, status, and existing details.
The track editor groups the existing fields and milestones, and uses the same
header treatment. The forms, data, and validation routes are unchanged.

## Acceptance criteria

- Both pages stay usable at 320 and 390 pixels, including a long unbroken name.
- Track values, progress accessibility, field labels, and retry controls remain intact.
- The same synthetic fixtures are used for the before and after captures at 390
  and 1280 pixels on both routes.

## Failure modes

Existing empty and failed-read states remain available.

## Observability

No new events or spans.

## Out of scope

Shared styles, other pages, and changes to growth planning or check-in behavior.
