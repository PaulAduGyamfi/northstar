# Full jobs from LinkedIn alerts and individual saves

Extends [company link resolution](../linkedin-check-links/spec.md) under
[ADR-0069](../../docs/adr/0069-linkedin-job-details.md) and
[ADR-0070](../../docs/adr/0070-linkedin-recovery.md) for SRC-002, SRC-005,
SRC-006 and UX-014.

## Acceptance checks

- On **Check now**, a posting with a company link and readable description
  becomes a normal job before the last Gmail message arrives. Test with
  an existing link, a new alert and a previously saved posting.
- **Save this job** and a later alert for that opening share one job,
  grade, explanation and application. Show the company, location,
  **Why this match**, **See the job** and **Prepare an application**.
  Open the employer posting directly. Keep existing application controls
  when a prior application exists.
- Preserve ID and user edits when completing a draft. Never overwrite
  a conflicting employer destination, copy another posting's details or
  create a score from a URL alone. No company link means no listing.
- Test the normal profile and preference requirements. Report missing
  details clearly. Allow another check without repeating completed jobs.
- With no new mail, retry active imports and saves from the last 30 days,
  including incomplete jobs with an ID and older records without a check row.
  Retry missing scores locally after resume and preference setup.
- With a saved company link, accept details for the issued LinkedIn ID
  without a repeated Apply action. Reject a changed or conflicting link.
  Match a unique employer job despite tracking parameters. Verify recovery
  from a public posting with the extension unavailable.
- Skip closed, removed, expired and ambiguous jobs. Reject redirects and
  private addresses. **Stop checking links** must cancel both checks
  without interrupting Gmail or board scans.
- With synthetic fixtures, time the first result during a running scan
  and exercise hundreds of imports. Limit per-arrival scoring to one job.
  Use the existing short progress read and coalesce overlapping updates.
  Validate preparation only in an isolated database with no worker.
