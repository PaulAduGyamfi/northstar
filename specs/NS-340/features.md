# NS-340: Refine the feature settings page

Status: implemented
Requirements: UX-013, UX-019, UX-033, UX-040
Rules that apply: ADR-0009, ADR-0035, ADR-0038, issue #661

## Why

A consistent Settings heading and separate cards make each feature's state,
explanation, and controls easier to read.

## Behavior

The page groups each feature's existing content in its own card. The same
labels, explanations, state, order, and controls are displayed inside each
card.

## Acceptance criteria

- Cards fit at 320 and 390 pixels in both themes.
- The switch text, picker state, and saved-setting source remain visible.
- Empty, failed-read, and signed-out views work as before.
- Before and after captures use the same synthetic data at 390 and 1280 pixels.

## Failure modes

The page retains its existing retry and sign-in views.

## Observability

No new events or spans.

## Out of scope

Changes to feature behavior, eligibility, and how choices are saved.
