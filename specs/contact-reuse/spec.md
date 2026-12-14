# Reuse saved contact details on application forms

Status — implemented locally for the application audit
Requirements — APPLY-001, APPLY-002, APPLY-004, APPLY-009, ANS-001, VER-007
Rules — ADR-0002, ADR-0003, ADR-0050 and the worker and test rules

## Why

A required Greenhouse custom question can repeat the standard email field. A saved answer should fill it without another request for input.

## Behavior

For required Greenhouse free-text questions, check the whole label against the shared contact vocabulary. Preserve an answer approved for the exact field and question. Otherwise use the package contact, including its application-specific email tag. The general form filler and its approval check share the expanded email and cellphone vocabulary.

## Acceptance criteria

- A simulated Greenhouse submission sends one request with identical tagged addresses in the standard and confirmation fields.
- The general filler recognizes “Confirm e-mail address” and “Cellphone number”.
- Missing, ambiguous and overlong details still stop preparation. A choice never receives a contact value from this rule.
- No new contact value earns answer-bank reuse credit.

## Failure modes and observability

Keep the existing unanswered-field and handoff events. Record the contact field as the source without logging its value. No new network calls or retries are introduced.

## Out of scope

Account automation, approval policy changes, receipt recognition and deployment.
