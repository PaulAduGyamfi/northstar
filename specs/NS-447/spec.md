# NS-447: Resume upload and active file management

Parent: #794. Issue #1089. CPG-001/002, UX-044.

## Problem and scope
Uploads need visible accepted formats, progress, clear results and removal controls. Users can remove a selected file without touching stored data, or explicitly remove the saved active resume. The latter retires the current source; historical profile facts, reports and approved application attachments remain available.

## Implementation
Use existing profile_source.superseded_at semantics. Serialize imports/removals on the candidate row, remove only the displayed source UUID, reject stale source removal if a new version exists, keep repeat removal idempotent. Current profile and usable-tailor readers already require an unsuperseded resume; no schema change. Session-only read/remove endpoints never log names or contents. UI confirms saved removal, disables simultaneous upload/removal, retains a failed upload for retry and validates successful results before clearing selection. Existing preflight warnings remain per File.

## Verification
Target profile DB tests cover inactive current facts, historical atoms, idempotency, reupload, candidate boundaries and stale versions. API tests exercise session/extension access and result status mapping. Web tests distinguish successful from failed HTTP200 outcomes. Full workspace lint/typecheck/test/build, hooks and evals through CI before independent reviewed merge.

## Limits
Removal is not secure erasure and does not cancel existing approved applications. It removes the active resume only; historical reports and previously approved attachments remain unchanged. No external actions or approval policy changes.
