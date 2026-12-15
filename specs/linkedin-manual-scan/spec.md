# Scan LinkedIn alerts on Check now

Status: implemented
Requirements: SRC-004 through SRC-006, INB-001, INB-002, INB-011
Rules that apply: ADR-0040, ADR-0063, .claude/rules/web.md

## Why
A working Gmail connection tells us nothing about the last import. Check now used
to poll employer boards alone, so it could finish without reading a single alert.

## Behavior
A signed-in check runs the due-board poll and an independent read-only search of
30 days of direct LinkedIn job alerts. The search uses the stored grant, verifies
each new or previously missed delivery and reuses successful receipts. Scheduled
checks still process a batch of 20. Display progress and refresh the listings
and totals when the check ends.

## Acceptance criteria
- [x] A second click shares the running check. Neither source blocks the other from starting.
- [x] One manual check covers more than 20 alerts, without duplicating listings on retry.
- [x] Paused sources, missing access, failed reads and a successful empty search are distinct.
- [x] The Jobs page refreshes even when no boards were due or a source failed.

## Failure modes
Google and Gmail use the existing breakers and timeouts. Preserve committed
receipts on failure. Show each source's own result and permit a new check.

## Observability
Reuse Google and Gmail spans. Report only states and counts to the scan UI.

## Out of scope
No new OAuth permissions, ordinary mail classification, change to application
mail cursors, model calls for alerts, or visits to LinkedIn.

## Open questions
None.
