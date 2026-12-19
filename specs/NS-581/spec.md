# NS-581: Store candidate-scoped growth evidence and review history

Issue #1484 · GRW-005, DNA-001, DNA-004

Parent: #1257

Approved cross-industry evidence expansion for Grow and Career DNA. Hold the migration lane for one append-only history table. Serialize candidate decisions. Keep revisions idempotent, preserve dismissal, require fresh review of changes, and reject stale decisions and conflicting batches. No change to HR facts or approvals.

Verification

Use PGlite with synthetic concurrent imports, distinct candidates, review, revision, rejection, replay and mutation guards. Confirm Drizzle has no residual schema changes.

Keep evidence separate from locked employment facts and submission permissions. Synthetic fixtures only.
