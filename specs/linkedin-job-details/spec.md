# Full jobs from LinkedIn alerts and individual saves

Extends [company link resolution](../linkedin-check-links/spec.md) under
[ADR-0069](../../docs/adr/0069-linkedin-job-details.md).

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
- With synthetic fixtures, time the first result during a running scan
  and exercise hundreds of imports. Limit per-arrival scoring to one job.
  Use the existing short progress read and coalesce overlapping updates.
  Validate preparation only in an isolated database with no worker.
