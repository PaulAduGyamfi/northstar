# NS-434: Keep older waiting approvals moving

Status: in progress
Requirements: APPLY-004, RES-006, RES-007, RES-009

## Why
The decision relay rereads only the newest 200 settled decisions. Older waiting workflows can remain hidden behind already completed ones.

## Behavior and plan
Read a bounded page using a durable per-candidate cursor, cycling back to the newest outcomes after the last page. Retain the existing seven-day eligibility window, undo and withdrawal precedence, candidate isolation, and per-round signal idempotency. Failed deliveries and workflows started after a pass are revisited on the next cycle. Persist page progress across worker restarts.

## Acceptance
More than 200 settled outcomes cannot hide an older waiting one. Each pass stays bounded; cycling survives process restart and revisits failed or late-started workflows. Existing undo, withdrawal and isolation tests stay green.

## Failure modes
Database failure rolls back cursor progress. Temporal delivery failure retains the existing retry/dead-letter behavior; cycling never marks an outcome permanently delivered.
