# Northstar visual refresh

Status: implemented and verified
Requirements: UX-010, UX-013, UX-015, UX-018, UX-019, UX-020, UX-033, UX-040
Rules that apply: ADR-0009, ADR-0038, and .claude/rules/web.md

## Why

Make Northstar feel more polished and easier to scan. Take inspiration from Apple's restrained typography and spacing and Instagram's compact navigation and clear use of accent color. Work within Northstar's approved Momentum direction.

## Behavior

The shared shell gives each screen a clearer title, quieter surfaces, and more distinct active navigation. Today gives its next action the strongest visual weight, with weekly numbers and activity grouped below. The other signed-in screens share the refreshed shell and palette. Navigation and controls give brief feedback, and progress indicators animate against the recorded numbers when the viewer allows motion. Light and night themes use a lavender and violet palette with rose warnings, blue actions, and the existing typography.

## Acceptance criteria

- [x] Today's next action stands out from the weekly numbers and activity.
- [x] Shared navigation makes the current section clear with readable labels at desktop and phone widths.
- [x] Today, To approve, Jobs, My applications, and Inbox are reviewed in both themes against synthetic data.
- [x] At 320px and 390px, the checked screens fit without horizontal scrolling and keep their 48px controls.
- [x] Web checks pass for contrast, keyboard focus, navigation, and reduced motion.

## Failure modes

Review empty, loading, and unavailable states with the refreshed styling. Each state continues to show its existing message and recovery action where applicable.

## Observability

Existing metrics and events cover the existing flows. Review desktop and mobile screenshots alongside the automated checks.

## Out of scope

Changes to routes, approval behavior, data, or dependencies.

## Open questions

This draft uses the provisional directory name `ui-refresh` because the request supplied no ticket number.

## Apple app redesign (December 2026)

At the user's request, replace the earlier visual direction rather than polish it. DESIGN.md
now defines neutral light and black dark surfaces, system typography, inset grouped lists,
an inset translucent desktop sidebar and a floating phone tab bar. Remove decorative accent
stripes, gradients and competing panel borders. Preserve the existing four primary sections
and More, API state, approval boundaries, error recovery and all existing routes.

Activity groups verified progress and actionable exceptions. Applications uses search and a
segmented status control above its history; View options contains advanced filters and
alternate views. Compact timestamps retain the full accessible description. Settings shares
the grouped-list treatment. No new dependencies or backend changes.

Validation: web lint/typecheck/tests/build; phone and desktop, light and dark; search, empty
results, reset, advanced filters, alternate views, keyboard focus, navigation and tab-bar
clearance. Synthetic preview only. Independent screenshot review follows implementation.
