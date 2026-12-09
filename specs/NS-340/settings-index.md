# NS-340: Refine the Settings index

Status: implemented
Requirements: UX-013, UX-019, UX-033, UX-040
Rules that apply: ADR-0009, ADR-0038, issue #661

## Why

Settings lists fifteen destinations. Giving each link its own row and grouping
the two lists makes it easier to find the right page and tap it on a phone.

## Behavior

The same links appear in the same groups, with the existing titles and one-line
descriptions. Each row is a single link with its description available to assistive
technology. The groups sit side by side when there is enough room. Individual
settings pages and actions stay as they were.

## Acceptance criteria

- Settings keeps all fifteen links, their names, destinations and order.
- The whole row is focusable and fits at 320 and 390 pixels in either theme.
- Before and after images capture the same synthetic session at 390 and 1280 pixels.
- Unreachable, HTTP error, and signed-out states preserve their current behavior.

## Failure modes

When Northstar can't be reached, the page keeps its retry prompt. Signed-out
visitors still go to sign-in.

## Observability

No new events or spans.

## Out of scope

Changes to individual Settings pages, forms or wording.
