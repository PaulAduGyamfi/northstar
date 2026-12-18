# ADR-0067 — Explicit verification of reusable answers for manual batches

**Status:** Accepted by Paul on 2026-12-18 ("i aprove allll", confirmed by him in the agent's session; NS-535, #1352).

Amends the manual batch restriction in ADR-0046 for APR-002 and ANS-003.

## Context

A rule can save a grounded answer without checking every claim a person would make. Reviewing
each identical use individually adds work without changing the wording being reviewed.

## Decision

- The signed-in user can choose **Verify & lock for batch** beside a displayed answer in Review.
  The API requires a preview for that exact lock revision within 30 minutes in the same session.
  It rechecks the current bank version and records the change as an append-only user event.
  Only a digest and the lock state enter the event payload. A stale tab cannot reinstate a
  revoked lock. The user can remove it in Review or Settings → Application answers.
- A lock binds one immutable rule-saved reusable answer, one literal catalog question wording
  and one exact text variant. A changed answer, a different question wording, company slots,
  and company-specific answers require individual review. Only mapped text fields on a known
  form can qualify. Every occurrence of rule-saved text must be covered, including text outside
  the fields. Otherwise the entire package stays outside the batch.
- Recompute eligibility when listing and deciding. Before writing a decision, serialize with lock changes
  on the same candidate and check that all revisions still match. The user must still approve each batch.
  Other reasons for individual review still apply, as do the existing single-card, notification,
  automatic approval, undo, submission and by-hand fill rules.

## Consequences

The package still stores no bank claim identity. The existing conservative text comparison
finds all rule-saved wording. A lock verifies the actual question and answer shown, independent
of which producer supplied the text. Ambiguous or unsupported fields stay in individual review.
