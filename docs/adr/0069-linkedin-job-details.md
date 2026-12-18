# ADR-0069 — Score LinkedIn postings as they arrive

**Status:** Partly superseded by [ADR-0077](0077-no-background-linkedin.md) (Paul, 2026-12-18, in
the agent's session; NS-539, #1361): the parts that rely on ADR-0068's background request no longer
hold. Details from a posting the user opens and saves still apply.

Accepted for the requested job detail and scoring behavior. This amends items 2
and 4 of [ADR-0068](0068-linkedin-company-links.md) for SRC-002, SRC-005,
SRC-006 and UX-014. All other authorization and stop conditions remain in force.

## Context

The earlier lookup saved a company destination on an email card. A card alone
lacked the job identity, description and fit evidence that the Jobs page and
application preparation use. Checking hundreds of messages also made a final
scoring pass a poor place to deliver the first match.

## Decision

- **Check now** retains the background request in ADR-0068. The isolated
  content script parses the response in an inert template. It never opens a
  tab, follows redirects, runs LinkedIn scripts or inserts nodes into the page.
  If details require JavaScript, the user can open the posting and choose
  **Save this job**.
- For the selected posting, Chrome may read the job description (up to 16,000
  characters), title, company and location alongside one verified external
  Apply action. Preserve requirement bullets. Reject ambiguous or mismatched
  postings. Exclude other listings, controls, account data and hidden content.
  Never forward raw HTML or browser credentials to the API. The API rechecks
  the issued ID and employer URL. No additional permissions, employer visit,
  application click or model call are needed for a complete posting.
- Both **Check now** and a structured **Save this job** use the ordinary job
  store. Normalize the source URL and applicant tracking system ID, retaining
  client-side job routes. Fill missing identity fields from the same owner's
  card or save. Preserve existing employer fields, edits and application history.
  Keep feed attribution distinct from direct board evidence.
- Publish each job and its locally computed fit score in one transaction.
  Read just that job and its score keys. Normal resume and preference
  prerequisites still apply. A scoring error leaves the job available to
  the normal retry pass. Import itself never queues or submits an application.
- A later user click revisits earlier link-only cards and incomplete captures
  within 30 days. A URL on its own can still open the company posting. Wait
  for reliable job details before offering a new score or preparation action.
  A missing employer link keeps the posting off the list. Never retry an ID
  twice during the same check.
- Progress reports only counts. Refresh the visible results when a job gains
  details, even if the number of available links stays the same. Keep the list
  interactive during checks and avoid overlapping refreshes.

## Consequences

Extension 0.5.1 and the updated API are required for scoped captures. Existing
records and migration 0178 remain compatible. The owner can disable the
extension to use only Gmail and employer matching. The LinkedIn terms and
account risks described in ADR-0068 still apply. See the
[operator guide](../runbooks/beta.md#linkedin-job-alerts).
