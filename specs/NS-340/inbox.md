# NS-340: Refine Inbox

Status: implemented
Requirements: UX-013, UX-014, UX-019, UX-033, UX-040, UX-043, INB-006, INB-011
Rules that apply: ADR-0009, ADR-0038, issue #661

## Why

Inbox groups emails by application and asks for decisions on other emails. Its
rows used the same plain presentation for the message, its details, and the
actions that follow. They now have more visible grouping and a consistent way
to open a message.

## Behavior

Proposals, unlinked emails, and application threads sit in separate cards with
an icon beside each heading. Row content and controls can share a line on a
wide screen and wrap on a phone. Application statuses use the shared pill and
the sender warning stays visible beside the message details. The Gmail link
and matching details use larger targets.

The existing data, status choices, linking, dismissing, regrading, and Gmail
destinations stay as they were. Styles live in the Inbox module.

## Acceptance criteria

- Inbox shows its existing sections and actions in both themes without sideways scroll
  at 320 or 390 pixels, including a long unbroken title and select option.
- Gmail opens the same allowed links. Existing sender warnings and keyboard focus are visible.
- Before and after screenshots use the same synthetic mail fixture at 390 and 1280 pixels.
- Empty and failed reads retain their original messages and links or retry controls.

## Failure modes

Inbox and proposed moves still read separately. Either error offers Try again.

## Observability

No new events or spans.

## Out of scope

Jobs, My applications, shared navigation, and changes to inbox or application behavior.
