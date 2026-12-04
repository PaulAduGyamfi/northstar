# NS-340: Refine the stories and writing settings

Status: implemented
Requirements: UX-013, UX-019, UX-033, UX-040, CPG-003, ANS-007
Rules that apply: ADR-0009, ADR-0038, issue #661

## Why

These two settings use the shared profile heading and give each existing
activity its own card so that instructions and controls are easier to scan.

## Behavior

Your stories sets the resume line apart from the questions and groups the
saved titles below the interview. How you write groups the measured guide and
phrase choices above the existing writing form. Form state, save behavior,
wording, and authenticated reads remain as before.

## Acceptance criteria

- Both routes fit at 320 and 390 pixels in either theme, including long text.
- The current resume line, saved stories, measured guide, and phrase choices
  remain readable.
- The empty, failed-read, and signed-out states still work.
- Comparison images use the same synthetic data at 390 and 1280 pixels.

## Failure modes

The routes retain the existing retry and sign-in states.

## Observability

No new events or spans.

## Out of scope

Changes to form logic, story drafting, and writing measurement.
