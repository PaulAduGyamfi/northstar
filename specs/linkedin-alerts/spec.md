# LinkedIn alerts in Jobs

Status: approved for implementation
Requirements: SRC-003–006, SRC-010, INB-001, INB-002, INB-011
Rules: ADR-0003, ADR-0040, ADR-0060, db.md, worker.md, tests.md

## Why
Use the alerts already arriving in Gmail to find employers and measure coverage.

## Behavior
Read the last 30 days in small batches under Gmail's existing guard. Check delivery
and authentication before reading a body. Extract stable posting IDs and lead fields.
Use the employer names to prioritize daily discovery. Only open employer board
matches enter the existing scoring flow. Jobs reports coverage across all filters.

## Acceptance criteria
- [x] Repeated emails and overlapping runs do not duplicate leads or feed evidence.
- [x] Untrusted deliveries are skipped without fetching their bodies.
- [x] A later board poll can resolve an earlier lead. Ambiguous roles stay unresolved.
- [x] Alert employers get priority within existing discovery limits and preferences.
- [x] Counts expose no mailbox content and reflect current open strong matches.

## Failure modes and observability
Retry interrupted batches without changing the regular inbox cursor. Report stops
through the existing inbox activity. Unknown formats cannot enter scoring.

## Out of scope
LinkedIn requests, sending mail, changing alert settings and applying from email.
