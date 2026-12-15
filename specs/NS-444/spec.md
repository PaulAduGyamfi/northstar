# NS-444: Resolve duplicate reviews and show incomplete sourced jobs

Parent: #794. Issue #1092. SRC-006, SRC-010, UX-044.

## Problem
Duplicate suggestions offer only a false-match dismissal. Real duplicates remain in review forever. Drafts discovered through feeds/HN do not appear in the manual-add list, hiding their missing title/company and existing completion path.

## Plan
Add explicit Mark same role for current suggestions, with application context and links for both records. Store a candidate-scoped append-only confirmation in migration 0174, serialize both choices on the suggestion and enforce mutual exclusion in insert triggers. Hide resolved reviews, preserve both jobs/applications, and retain the existing duplicate pairs for automatic queue protection. Do not change #1012 matching algorithms or cancel any queued/in-flight/submitted application.

Include up to 50 recent source drafts in Saved jobs beside manually added jobs, deduplicating IDs. State exact missing fields and show the existing guarded FillDraftForm with the source link. Never invent posting details or imply that filling a draft submitted an application.

## Verification
DB integration: confirmation idempotency, conflicting choices via writes and raw SQL, candidate boundaries, append-only enforcement, unchanged application histories and duplicate queue holds. HTTP session/result mappings and existing-app context. Web plain language and exact missing-fields regressions. Targeted checks first, then full workspace lint/typecheck/test/build plus required hooks/evals in CI and independent code/security review before pinned merge.

## Limits
Confirmation resolves the review and records a verified relation; it does not retroactively cancel existing applications. Existing duplicate queue rules still choose one role when neither has an application. Non-standard source drafts still need accurate user input when a title/company cannot be read; this slice makes that gap visible without guessing.

### Follow-up • Inline duplicate controls (SRC-006, APPLY-001)

On Jobs, Saved and job details, name the existing application, its stage and its posting source.
Offer linking and skipping or dismissing an uncertain match in place. A confirmed pair with a
standing application blocks another queue entry, including stale or racing manual requests.
Preserve the existing automatic holds on suggestions, allow false-match correction and never
cancel or rewrite an existing application. Test the queue race, API response and page actions.
