# NS-511: ADR: one-click extension fill for an approved application

Status: implemented (ADR drafted, Proposed; no code)
Requirements: APPLY-006, ACC-007, NFR-SEC-004, OBS-001
Rules that apply: ADR-0019, ADR-0029, ADR-0030, ADR-0048, ADR-0051, ADR-0078,
`.claude/rules/extension.md`, ADR-0016 (agents never change accepted ADRs)

## Why
Today the extension fills a form only after Paul copies a one-time code from the web app and
pastes it into the popup (ADR-0030). Since NS-477 most jobs go to the Copilot, so that copy and
paste happens on nearly every application. Paul asked (#1257, workstream 4) for a record that
weighs a one-click fill: the popup recognises the open tab as an application waiting for him and
fills it with what he approved, with no code.

## Behavior
This ticket writes `docs/adr/0080-one-click-extension-fill.md` (Proposed). It changes no code.
It offers four options: an armed window that replaces the code (recommended), one-click on the
token alone for every waiting application, the same for handoffs only, or keeping the code.
Paul accepts, amends or rejects it before any endpoint is built.

## Acceptance criteria
- [x] ADR-0080 states the endpoint, what it serves and never serves, the match rule, what an
  extension-token thief could read, rate limits, the audit event, the code flow kept as fallback,
  and why no in-page button appears without a click (no new host permissions).
- [x] It names what it amends in ADR-0019, ADR-0029, ADR-0030, ADR-0048 and ADR-0051 without
  editing those records.
- [x] security-reviewer has reviewed it twice; no critical findings remain, and its should-fix
  items are applied.

## Failure modes
None at runtime: no code.

## Observability
The ADR specifies the audit event and span outcomes the later code must emit.

## Out of scope
Any code, migration or manifest change.

## Open questions
For Paul, in the ADR: pick option 1, 2, 3 or 4.
