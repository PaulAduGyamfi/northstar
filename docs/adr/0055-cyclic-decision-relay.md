# ADR-0055: Cycle through settled application decisions

Status: accepted · Date: 2026-12-14
Requirements: APPLY-004, RES-006, RES-007, RES-009

## Context
A fixed newest-200 read can repeatedly return completed workflows while an older waiting workflow never receives its approval.

## Decision
Store one mutable request-ID cursor per candidate. The reader locks this row, reads up to 200 eligible requests in UUID order after the cursor, and saves the last ID in the same transaction. At the end it wraps to the first page. No request is marked delivered; the existing seven-day window and current Gate outcome remain authoritative on every read.

The cursor survives restarts, bounds each pass to 200 Temporal queries and signals, and lets concurrent readers advance disjoint pages. A failed send or late-started workflow is revisited on a later cycle. A database failure rolls back position advancement. A process dying after a read may delay its page until wraparound but cannot permanently acknowledge it.

## Consequences
A large backlog takes multiple passes. Newly settled requests before the cursor wait until wraparound. Request UUID ordering avoids an outcome changing its timestamp and moving repeatedly ahead of progress. Cursor state contains only IDs; it is not an audit record or submission proof. The existing seven-day age limit still applies.
