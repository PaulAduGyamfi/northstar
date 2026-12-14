# ADR-0058: Preserve Ashby post-click evidence

Status: Accepted · Date: 2026-12-14 · Issue #1053
Requirements: APPLY-006, APPLY-008, RES-006.

Ashby can leave the same application form visible after Submit. This is not evidence that the
approved form changed. Preserve two fixed diagnostic outcomes: `validation_failed` when a visible
invalid control remains, and `unconfirmed` when there is no clear browser receipt and no such
control. No field labels, entered values or employer messages enter the diagnostic code.

Both outcomes retain `no_confirmation`, the durable recorded press and the existing no-repeat
submission claim. A visible invalid field does not prove that nothing reached the employer. The
UI explains what to inspect and asks for receipt reconciliation before another send. Network
success alone is never proof. A delayed receipt still needs the existing visible confirmation
checks before proof and Submitted are recorded. Migration 0169 extends only the fixed-code check.
