# ADR-0070 — Recover details for existing LinkedIn imports

**Status:** Accepted by Paul on 2026-12-18 ("i aprove allll", confirmed by him in the agent's session; NS-535, #1352). Partly superseded by [ADR-0077](0077-no-background-linkedin.md) (Paul, 2026-12-18; NS-539, #1361): the parts that rely on ADR-0068's background request no longer hold. Proposed for SRC-002, SRC-005, SRC-006 and UX-014. Extends
[ADR-0068](0068-linkedin-company-links.md) and
[ADR-0069](0069-linkedin-job-details.md) for manual checks.

## Context

Some imports already have a company link or a draft job ID but lack a description.
LinkedIn can return the description without repeating the external Apply action.
Other postings already have a scored employer job under a different tracking URL.
Reimporting email cannot reliably repair these cases.

## Decision

- **Check now** revisits active imports and saves from the past 30 days. Retry
  missing grades for complete jobs locally. Before fetching employer details,
  look for a unique job matching the posting identity, company and role.
  Preserve edits, prior applications and source attribution.
- Extension 0.5.2 can return details with a null URL when the API issued that ID
  with `hasCompanyLink: true`. The API keeps the saved URL private and rechecks it
  before accepting the response. One matching structured JobPosting can provide
  a description in static HTML. Only a verified Apply action supplies a new link.
  Chrome needs no additional permissions and opens no tabs.
- Independently of Chrome, the API may read a validated saved employer posting
  or its public recruiting platform endpoint. Never follow an email URL or
  fetch LinkedIn on the server. Use up to three concurrent reads. Require
  public HTTPS, pin the checked address and bound time and response size.
  Reject prohibited sites, redirects, conflicting job identities and ambiguous
  or expired structured postings. Send no browser credentials. Run no page
  scripts or models.
- Recheck the session, Google reads and job feeds switches and saved destination
  before writing. Publish progress as counts while Gmail and board checks continue.
  **Stop checking links** calls the initiating session's
  `POST /system/manual-scan/stop-links` to cancel both lookups. Losing the browser
  connection stops only the LinkedIn check. Neither lookup starts on a schedule.

## Consequences

Public employer requests expose the user's IP address to the destination even
with Chrome disabled. A posting that requires scripts or sign-in may still
need **Save this job** on the employer's page. A grade needs a real description,
resume and preferences. Recovery never prepares or submits an application.
See the [operator guide](../runbooks/beta.md#linkedin-job-alerts).
