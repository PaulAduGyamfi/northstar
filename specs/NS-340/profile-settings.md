# NS-340: Refine the contact, past jobs, and resume settings

Status: implemented
Requirements: UX-013, UX-019, UX-033, UX-040, APPLY-001, DX-011, CPG-001
Rules that apply: ADR-0009, ADR-0038, issue #661

## Why

These three settings screens collect the information Northstar uses to prepare
applications. Consistent page headings and form panels make each screen easier
to read, and the native resume picker gets the same visual treatment.

## Behavior

The headings and form panels share styles local to these three pages. Contact
labels and fields sit side by side on wide screens and stack on phones. Job
records retain their fieldsets and native month and current-job controls. The
resume screen keeps its native picker and existing Add button.

## Acceptance criteria

- Contact, past jobs and resume settings fit at 320 and 390 pixels in both themes.
- Existing links, fields, labels, input rules, and signed-out or failed reads
  behave as before.
- Each page has 390 and 1280 pixel before and after images from matching synthetic
  fixtures. No resume is selected or uploaded.

## Failure modes

Each screen keeps its existing retry or sign-in state, without exposing a form
when its existing read condition prevents it.

## Observability

No new events or spans.

## Out of scope

Changes to client form logic, APIs, data, and other settings pages.
