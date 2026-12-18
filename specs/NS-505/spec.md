# NS-505: Remove personal application references from public documentation

Status: local review
Requirements: NFR-SEC-005, AGENTS.md public repository rule
Rules that apply: ADR-0011, synthetic examples only

## Why
Support notes and form diagnostics can identify a person's job search even when the
run stopped before submission. A public reader only needs the technical observations.

## Behavior
Describe forms by recruiting platform and distinguish repeated examples by order.
Use placeholders for specific posting IDs. Keep host rules, measurements, field names,
failure codes and the distinction between a diagnostic and a submission.

## Acceptance criteria
- [x] Review the reported examples and search the rest of docs and specs for related incidents.
- [x] Remove identifying details from personal narratives and retain technical references.
- [x] Leave accepted decisions, harness rules and application code unchanged.

## Failure modes
A technical reference may also appear in a personal narrative. Review it in context.
A blanket replacement would obscure host matching and break troubleshooting instructions.

## Observability
Documentation only. No events or runtime changes.

## Out of scope
History rewrites, published issues, accepted ADRs, harness files and changes to commit checks.

## Open questions
None for this cleanup.
