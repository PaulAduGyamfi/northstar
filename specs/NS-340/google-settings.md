# NS-340: Refine Gmail and Calendar settings

Status: implemented
Requirements: UX-013, UX-019, UX-033, UX-040
Rules that apply: ADR-0009, ADR-0038, ADR-0040, issue #661

## Why

The shared Settings header and a separate card make the connection state,
messages, and available actions easier to scan.

## Behavior

The existing Gmail and Calendar connection content appears in one card.
Setup guidance and known connection results have their own visual treatment.
The page retains the existing controls, wording, and result roles.

## Acceptance criteria

- The page fits at 320 and 390 pixels in both themes.
- Connected, disconnected, broken, unconfigured, failed-read, and signed-out
  states retain their existing text and available controls.
- The existing success and error announcements remain associated with their
  result codes.
- Before and after images use the same synthetic API state at 390 and
  1280 pixels.

## Failure modes

The page retains its existing retry and sign-in views.

## Observability

No new events or spans.

## Out of scope

Changes to authentication, Google requests, grants, or connection controls.
