# Explain and unblock applications

Status: approved
Requirements: APPLY-006, UX-020, DSH-006
Rules that apply: ADR-0003, ADR-0009, ADR-0012, .claude/rules/web.md

## Why
My applications can say “Needs you” without explaining the stop or putting the next step within reach.

## Behavior
Show the reason for preparation stops in My applications. On the application page, link to the relevant settings, saved-answer form, or job posting. Show the matching open handoff with its reason and existing controls.

## Acceptance criteria
- Recognized preparation blockers have plain wording and a relevant action.
- A submission handoff shows only on its own application and uses the existing outcome and pre-fill checks.
- Uncertain submission outcomes ask the user to check before sending again.

## Failure modes
A failed handoff read can be retried. A missing or unsafe posting URL leads to Jobs. Unknown reasons get plain fallback wording.

## Observability
Existing handoff events record outcomes.
