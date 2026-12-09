# NS-340: Refine company watch and fresh-job alert settings

Status: implemented
Requirements: UX-013, UX-019, UX-033, UX-040, SRC-002, SRC-013, SRC-015, SRC-017
Rules that apply: ADR-0009, ADR-0038, issue #661

## Why

Company watch and alert settings use the shared Settings heading and organize
different controls into distinct areas.

## Behavior

Companies to watch separates discovery, the add-company form, and the
watch list. Fresh-job alerts groups the three existing forms and gives
their controls room to wrap at narrow widths.

## Acceptance criteria

- The pages fit at 320 and 390 pixels in both themes, including long names.
- The watch status and action labels stay visible, including for a stopped
  company and an empty list.
- The displayed alert values, their sources, and the quiet-hours, time-zone,
  and priority controls retain their meaning and order.
- Comparison images use the same synthetic data before and after at 390
  and 1280 pixels.

## Failure modes

The routes retain the existing retry and sign-in states.

## Observability

No new events or spans.

## Out of scope

Changes to watch/discovery actions, board checking, alerts, or form logic.
