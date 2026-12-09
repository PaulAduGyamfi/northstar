# NS-340: Refine the one-line summary and work settings

Status: implemented
Requirements: UX-013, UX-019, UX-033, UX-040, DX-009, DX-010
Rules that apply: ADR-0009, ADR-0038, issue #661

## Why

These two settings collect related pieces of a profile. They benefit from the
same heading and form panels used for the other profile settings.

## Behavior

The one-line summary keeps its existing text field and resume-line checkboxes,
with the evidence grouped in a visible fieldset. Work since your last job uses
a separate card for the existing spoken answer and keeps the project editor
below it. The pages keep all existing authenticated reads, form behavior, and
wording.

## Acceptance criteria

- Both routes fit at 320 and 390 pixels in either theme, including long text.
- The previously selected resume line and saved project fields read the same.
- The no-resume link, blank project, failed reads, and signed-out states remain.
- Comparison images use the same synthetic data at 390 and 1280 pixels.

## Failure modes

These pages retain their existing retry and sign-in states.

## Observability

No new events or spans.

## Out of scope

Changes to thesis or project form logic, job applications, and other settings.
