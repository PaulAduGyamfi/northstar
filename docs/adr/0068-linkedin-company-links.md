# ADR-0068 — Resolve employer links on Check now

**Status:** Superseded by [ADR-0077](0077-no-background-linkedin.md) (Paul, 2026-12-18, in the
agent's session; NS-539, #1361). Nothing loads LinkedIn in the background any more.

Accepted for the owner's requested **Check now** behavior (SRC-002, SRC-005, SRC-006,
INB-001 and UX-014). This decision makes a narrow exception to
[ADR-0003](0003-sourcing-and-automation-boundaries.md) and
[ADR-0063](0063-linkedin-email-alerts.md) for one user-initiated extension action.

## Context

An authenticated Gmail alert can identify a LinkedIn posting without providing the
employer's URL. Users want to open the employer posting directly, including for earlier
imports. A successful email import alone cannot establish that destination.

## Decision

1. A trusted **Check now** click on local Activity or Jobs arms the extension for one run.
   Only the signed-in `POST /system/manual-scan` response supplies its random scan ID.
   The extension presents that ID and its own key to `POST /jobs/linkedin/resolve`.
   The API checks the initiating session and the Google reads and job feeds switches.
   It issues one numeric posting ID at a time and accepts a result only for that ID.
2. Include unresolved imports from the last 30 days, including earlier scans and alerts
   saved during this run. Include active LinkedIn jobs saved directly within the
   same window if the posting ID is clear. The extension worker requests only
   `https://www.linkedin.com/jobs/view/<id>/` without redirects or browser tabs.
   The isolated content script parses the response in an inert template, checks
   posting metadata and reads an unambiguous **Apply on company website** link.
   Never attach the template to a page. Script-only destinations can remain unresolved.
   Decode a single safety redirect locally and validate the HTTPS URL again in the API.
   Never click Apply, visit the employer URL during lookup or forward page text or
   browser credentials to Northstar.
3. Stop on sign-in, verification, redirect, cancellation, page disconnect, timeout or loss of authorization. A run
   lasts at most two hours. No timer, scheduled worker or background crawl starts another
   run. Server-side LinkedIn fetching, bulk list capture on prohibited sites, automated
   LinkedIn applications and challenge evasion remain out of scope.
4. Save a resolved link without creating an application, score or employer match.
   Migration 0178 records misses and explicit **Save this job** captures by owner and
   posting ID. A later email can reuse a capture. Subsequent clicks check unseen postings
   before retrying misses. Never overwrite a match or capture that arrived during lookup.
5. Filter unresolved LinkedIn listings and collapse duplicate destinations before
   pagination. Show counts of usable postings separately from emails checked.

## Consequences

Chrome needs access to `https://www.linkedin.com/*` because the click occurs on
Northstar. LinkedIn can associate page visits with the signed-in account. Automated
reads may violate its terms and lead to restrictions. Users can disable the extension
to retain Gmail imports and board matching without browser lookups. Reverting the
extension and API leaves existing employer links usable and migration 0178 in place.
See the [operator guide](../runbooks/beta.md#linkedin-job-alerts) for setup and recovery.
