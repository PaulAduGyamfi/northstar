# NS-340: Refine application sending settings

Status: implemented
Requirements: UX-013, UX-019, UX-033, UX-040, APPLY-004
Rules that apply: ADR-0009, ADR-0038, issue #661

## Why

The shared Settings heading and separate cards make it easier to read the
current setting, safeguards, and available controls.

## Behavior

The page groups the existing status and safeguards above the existing form.
The native fields share two columns where space allows and stack on narrow
screens. Text, field order, control hierarchy, and actions stay the same.

## Acceptance criteria

- The page fits at 320 and 390 pixels in both themes.
- The disabled sending state, default options, safeguards, and any other rule
  notice retain their existing text and order.
- Failed reads and signed-out visits retain their existing views.
- Paired images at 390 and 1280 pixels use the same synthetic disabled state.

## Failure modes

The page retains the existing retry and sign-in views.

## Observability

No new events or spans.

## Out of scope

Changes to application sending, rules, saves, previews, and authorization.
