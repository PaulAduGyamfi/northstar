# ADR-0077 — Nothing loads LinkedIn in the background

**Status:** Accepted by Paul on 2026-12-18 ("i aprove allll", confirmed by him in the agent's session; NS-535, #1352). Proposed (NS-476, issue #1197, parent #1191) for Paul to accept. Supersedes
[ADR-0068](0068-linkedin-company-links.md), and the parts of
[ADR-0069](0069-linkedin-job-details.md) and [ADR-0070](0070-linkedin-recovery.md)
that rely on its background request. Restores [ADR-0003](0003-sourcing-and-automation-boundaries.md)'s
boundary for LinkedIn. Keeps [ADR-0063](0063-linkedin-email-alerts.md) unchanged.

## Context

ADR-0068 let the extension request `https://www.linkedin.com/jobs/view/<id>/` in the
background after **Check now**, with the user's own LinkedIn session, while the user was
looking at Northstar. ADR-0069 and ADR-0070 read job details from those background
responses. For Northstar offered to other people, this is a terms and account-ban risk for
every user: LinkedIn can tie automated page reads to the signed-in account.

## Decision

1. Nothing in Northstar loads a LinkedIn page that the user isn't viewing. The extension
   loses the background lookup and the Northstar-page content script that started it. The
   service worker takes no lookup connection. The API loses `POST /jobs/linkedin/resolve`,
   and `POST /system/manual-scan` no longer issues a scan ID.
2. The extension holds no `https://www.linkedin.com/*` host permission. **Save this job**
   on a posting the user has open still reads that tab, through `activeTab` and
   `scripting` after the user's click (ADR-0069's selected-posting capture). It fetches
   nothing and keeps ADR-0069's limits on what it reads and sends.
3. LinkedIn email alerts keep working as ADR-0063 decides: Northstar reads Gmail, never
   LinkedIn.
4. ADR-0070's recovery stays: on **Check now** the API may read a saved, validated employer
   posting or its public recruiting platform, never LinkedIn, under ADR-0070's limits.
   **Stop checking links** stops it.
5. A test fails when an extension source that calls `fetch` names LinkedIn, or when the
   service worker accepts a connection from a page.

## Consequences

Alert postings without an employer link stay link-only until the user opens one on
LinkedIn and saves it, or a board or employer read supplies a match. Jobs says so in
plain words. Migration 0178's tables and the stored captures and misses stay; the database
reader that served the lookup queue was removed in NS-481. Users
reload extension 0.6.0, which asks for fewer permissions. See the
[operator guide](../runbooks/beta.md#linkedin-job-alerts).
