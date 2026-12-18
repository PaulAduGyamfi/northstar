# ADR-0080 — One-click extension fill for an application waiting on Paul

**Status:** Proposed (NS-511, #1285; parent #1257, workstream 4) · **Date:** 2026-12-18 ·
**Amends, once accepted:** ADR-0019 (its consequence "no reads"), ADR-0029 and ADR-0030 (a grant
from Paul's session, pasted as a code, is the only way the extension reads a package) and ADR-0048
(the same for sites Paul applies to himself, and for Copilot pages since ADR-0078)

> Paul picks option 1, option 2 or neither. No endpoint is built until he does. Once one is
> accepted, the code's PR updates the "Amended by" lines of ADR-0019, ADR-0029, ADR-0030 and
> ADR-0048. An agent never edits an accepted record itself.

## Context
The extension fills a form only after Paul copies a one-time code from the web app and pastes it
into the popup:
- ADR-0029: a grant from Paul's session, used once, valid for 2 minutes.
- ADR-0030: the grant travels as a pasted code.
- ADR-0048 and ADR-0051: the same code for sites he applies to himself and for label fills.

A leaked extension token alone reads nothing.

Since NS-477 (ADR-0078) every job outside four sites goes to the Copilot. Paul opens the page,
the extension fills it, and he presses Submit, so the copy, switch tab and paste now happens on
nearly every application. #1257 asks for a record that weighs one click instead: the popup
recognises the tab Paul is on as an application waiting for him and fills it.

Facts this rests on:
- **Where the token lives.** It is in `chrome.storage.local`. The API listens on `127.0.0.1` only,
  and the extension's options refuse any other address (ADR-0019 item 5). So the token is useful
  only to code running on Paul's machine as him, or able to reach his loopback.
- **What it opens today.** Capture and sync endpoints (jobs, GitHub, Udemy, AI projects), which
  write and answer counts. With a grant, it also opens `POST /handoffs/package` and
  `POST /applications/by-hand-values`.
- **Wrong tokens** share sign-in's limit: 5 a minute (`server.ts`).
- **What a fill carries today:**
  - the approved contact (name, email, phone);
  - approved answers, by field name or by label;
  - where the extension may fill (`fillAt`).
- **What a fill never carries today:**
  - a file (the resume and cover letter stay Paul's own upload);
  - a vault password;
  - a later-page value;
  - an answer no one approved: drafts are left out, and on by-hand pages so are answers a rule banked (`approvedByPaulOnly`).
- **Each fill is audited before anything leaves** (`handoff.prefilled` or `by_hand.prefilled`,
  keyed per grant; ids and counts only). If the event can't be written, nothing is served.
- **Permissions.** The manifest grants `activeTab`, `scripting`, `storage` and
  `http://127.0.0.1/*`. Content scripts run only on Udemy and Claude artifact pages. The extension
  sees a job site's tab only after Paul clicks its icon (`activeTab`).

## Decision (proposed)
The agent recommends **option 1**. Both options share the rules under "Whichever is chosen".

1. **Match on the extension token, inside fixed limits.** `POST /extension/handoff-match`
   (`auth: "extension"`, body `{ url }`, 4 KB limit). The popup sends it only when Paul presses
   "Fill this form", with the active tab's URL read after that click.
   - The server returns the fill for the one application waiting on Paul whose page is exactly
     that URL.
   - With no exact match it answers one fixed refusal, and the popup offers the code field as
     today.
   - Cost: a leaked token, used from Paul's machine with a guessed or harvested page address (his
     browser history holds them), reads what Paul approved for that one application while it
     waits on him. ADR-0019's "a leaked token alone reads nothing" becomes "reads nothing but
     approved fills for applications waiting on Paul, one exact address at a time, rate-limited
     and each one in the feed".
2. **Match only inside a window Paul opens.** The same endpoint, but it answers only for an
   application Paul armed from his session in the last 30 minutes. He arms one with a "Fill with
   the extension" button on its page in the web app, which replaces the code and the paste.
   - Cost: Paul still opens the web app once per application, though he copies nothing.
   - A leaked token alone reads nothing outside armed windows.
3. **Neither:** keep the pasted code (ADR-0030). This is the safest choice and keeps today's
   extra steps.

Whichever is chosen:
- **Applications waiting on Paul only.** A match is one of:
  - an open handoff whose package approval still verifies at the moment of the read
    (`readHandoffPackage`, ADR-0029; the by-label fill of ADR-0051 the same way);
  - an application whose newest stop is `apply_by_hand` and whose page the extension may fill
    today (`byHandSite`, or a Copilot page with a `fillAt` on a site whose terms allow a visit,
    ADR-0078; never SmartRecruiters while its `copilotFillAt` is null, NS-488).

  The stop must be under 14 days old, so an old stop can't be read through this endpoint. Nothing
  else is ever served: no drafts waiting for approval, no answers a rule banked for a by-hand
  page, no vault password, no other application.
- **The same values as the code flow, never more.** The response is exactly what
  `/handoffs/package` or `/applications/by-hand-values` serves for that application today. It is
  built field by field, never with a file or the resume PDF. A thief therefore never gets Paul's
  tailored resume this way.
- **An exact page.** The tab's URL and the application's page are compared after the same steps
  on both sides:
  - https only, with no username, password or port;
  - lowercase host, trailing dots removed;
  - the path without a trailing slash; the query and fragment dropped.

  The application's page is the handoff's apply URL, or the job's `handApplyUrlOf` page. Host and
  path must be equal: never a prefix or a host alone, even where the code flow's `fillAt` allows
  a prefix. If two applications match, it is a refusal, and Paul uses the code.
- **One answer for every miss.** No match, ambiguous, approval no longer live, stop too old,
  switch paused and over the limit all return `404 no_match`, with the reason recorded only as the
  span's outcome code. This way a probe can't learn whether an application exists at an address.
  The token check stays first. A wrong token is still a 401 and counts toward sign-in's 5 a minute.
- **Rate limits,** in memory like the grants:
  - at most 6 match requests a minute and 30 an hour, served or not;
  - after 5 misses in a row, nothing is served for 10 minutes;
  - every limit hit records one `extension.match_throttled` event a day (actor `system`, counts
    only), so Status and the feed show probing Paul didn't do.
- **Audited before anything leaves.** A served match writes the same `handoff.prefilled` or
  `by_hand.prefilled` event as today, with `method: "match"`, keyed per request. If the event
  can't be written, nothing is served, as today. The feed line says "The extension filled …",
  so a fill Paul didn't make is visible to him.
- **Logging.** No URL, host or path goes into an event, span, log or error. The span carries the
  outcome code only, and the request body is never logged.
- **A pause switch.** A switch on Status pauses one-click matching (its name needs a migration
  widening the switch list). While it is paused every match answers `no_match`. Paul can turn
  one-click off at once without touching the token. The code flow stays whatever the switch says.
- **The code flow stays as the fallback.** It needs no change and covers:
  - a page whose address differs from the stored one (Workday's `/apply`, Google's application form);
  - a paused switch;
  - a miss.
- **Still only after a click, with no new permission.**
  - The popup reads the tab's URL only after Paul opens it and presses "Fill this form".
  - It injects the fill into that tab's main frame only and never presses Submit.
  - No content script runs on a job site. A floating "Fill" button inside the page would need
    host permissions for every job site, and this record doesn't grant them: the manifest and
    `manifest.test.ts` stay as they are.
- **The model is never in the path.** Matching, normalising and the checks are plain code.

## Alternatives considered
- **`GET /extension/handoff-match?url=`** (as #1285 put it). A read that writes an audit event
  isn't a safe GET, and a query string is the part of a request most often logged by tools in
  between. Every other extension read is a POST with a body limit.
- **Match by host, or by the code flow's `fillAt` prefix.** On a company's own careers site
  `fillAt` is the host alone. A thief would then need only the host to read the fill. Exact pages
  cost some misses, and the code covers those.
- **Push the fill into the extension when Paul opens the page,** with a content script on job
  sites. That needs host permissions for every job site and acts without his click. Rejected for
  the same reasons as ADR-0030's deep link.
- **Bind the token to the browser** (a device key in the extension that signs each request).
  Code that can read `chrome.storage` as Paul can read that key too. It adds work without
  changing what a local thief can do.

## Consequences
- With option 1, Paul applies on a Copilot page with two clicks: the extension's icon, then "Fill
  this form". There is nothing to copy. On a page whose address differs from the stored one, the
  code still works as today.
- A leaked extension token becomes a narrow read credential, and ADR-0019's consequence is
  rewritten:
  - it serves only applications currently waiting on Paul, at most 14 days old;
  - only by their exact page address;
  - at most 6 a minute and 30 an hour;
  - each one shown in the feed;
  - never files, passwords or unapproved text.
  The token can be used only from Paul's machine, since the API is on 127.0.0.1, and Paul can
  pause matching from Status.
- With option 2, ADR-0019's "reads nothing" holds outside the windows Paul opens, at the cost of
  a stop at the web app per application.
- Later code adds:
  - the endpoint and its limits;
  - the switch, with a migration for its name;
  - the `method` field on the two `*.prefilled` events;
  - the throttle event and its feed and Status words;
  - the popup's try-match-then-code flow.
  Each comes with tests that fail without it. The extension's permissions don't change.
