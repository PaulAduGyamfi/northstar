# ADR-0080 — Extension fill without pasting a code

**Status:** Accepted, option 1: the armed window (Paul, 2026-12-18: "Accept option 1"; recorded
by NS-517, #1304; proposed by NS-511, #1285; parent #1257, workstream 4) · **Date:** 2026-12-18 ·
**Amends:** ADR-0019 (its consequence "no reads"), ADR-0029 and ADR-0030 (a grant
from Paul's session, pasted as a code, is how the extension reads a package), ADR-0048 (the same
for sites Paul applies to himself and, since ADR-0078, Copilot pages) and ADR-0051 (Proposed; its
by-label fill is built and is covered the same way)

> **Accepted: option 1, the armed window.** A click in the web app arms one application for 10
> minutes. Outside an arm, the extension token alone reads nothing.
>
> **Option 2 is rejected.** Token-only matching on by-hand and Copilot pages would hand Paul's whole stored
> profile for forms to anyone holding the token and one page address. Nothing in that profile was
> approved for that application. Options 3 and 4 are not taken: option 3 saves little of the
> pasting, and option 4 keeps the paste on nearly every application.
>
> The "Amended by" lines of ADR-0019, ADR-0029, ADR-0030 and ADR-0048 name this record (NS-517).
> Nothing is built yet. The code's PR rewrites `.claude/rules/extension.md`'s "the extension token
> alone reads nothing" to match.

## Context
How the fill works today:
- The extension fills a form only after Paul copies a one-time code from the web app and pastes
  it into the popup.
  - ADR-0029: a grant from Paul's session, used once, valid for 2 minutes.
  - ADR-0030: the grant travels as a pasted code.
  - ADR-0048 and ADR-0051: the same code for sites he applies to himself and for label fills.
- A leaked extension token alone reads nothing.

Why it matters now:
- Since NS-477 (ADR-0078), every job outside four sites goes to the Copilot. Paul opens the page,
  the extension fills it, and he presses Submit.
- So the copy, switch tab and paste now happens on nearly every application.
- #1257 asks for a record that weighs filling without the code.

ADR-0029 already weighed reading on the extension token alone (its option 1, with a random
122-bit handoff id as the key) and turned it down. Option 2 below is that design with the page
address in place of the id. An address is much easier to learn than a random id. It sits in
Paul's browser history and in the posting itself. The trade looks different now only because the
Copilot made the paste an every-application step.

Facts this rests on:
- **Where the token lives.**
  - It is in `chrome.storage.local`, which is plain on disk. Unlike Chrome's cookie store, it has
    no operating-system or app-bound encryption. So same-user malware gets the extension token far
    more easily than Paul's web session. That is the attacker option 2 would newly empower.
  - Content scripts can read `storage.local` by default. One of the extension's content scripts
    (`ai-project-content.js`) runs in every frame on three patterns, including the user-content
    origins `*.claudeusercontent.com` and `*.claude.site`. That is a second way to reach the token
    if such a page's renderer is compromised.
- **Where the API listens.** Only on `127.0.0.1`, and the extension's options refuse any other
  address (ADR-0019 item 5). So the token is useful only to code on Paul's machine, including
  another OS user there.
- **Who can't call an extension endpoint** (checked in `server.ts`):
  - A web page can't: the `chrome-extension://` Origin check, the JSON content type with no
    preflight answer, and the `Host` allow-list (against DNS rebinding) stop it.
  - Another extension can send an extension Origin, but it still needs the token.
  - Wrong tokens share sign-in's limit of 5 a minute.
- **What the token opens today.**
  - Capture and sync endpoints (jobs, GitHub, Udemy, AI projects), which write and answer counts.
  - With a grant only: `POST /handoffs/package` and `POST /applications/by-hand-values`.
- **What a fill carries.** It depends on the kind of application, and the two kinds are not alike:
  - **A handoff** (a stopped submission, ADR-0029 and ADR-0051): the package Paul approved for
    that application, meaning its contact and its approved answers. Its approval is re-checked at
    the moment of the read (`readHandoffPackage`).
  - **A by-hand or Copilot page** (ADR-0048, ADR-0078): there is no package and no Gate approval
    for that application. The fill is built from Paul's stored profile for forms:
    - his contact details;
    - every factual setting (salary expectation, work authorization, sponsorship, current
      location, notice period, start date, LinkedIn address and the eligibility answers);
    - every bank answer he approved himself, adapted to the company.
    Answers a rule banked are left out (`readNewestBankAnswers` with `approvedByPaulOnly`, bound
    in `apps/api/src/bin.ts`).
  - **Never:** a file (the resume and cover letter stay Paul's own upload), a vault password, a
    later-page value or a draft waiting for approval.
- **Every fill is audited before anything leaves.** It writes `handoff.prefilled` or
  `by_hand.prefilled`, by `user`, keyed per grant, with ids and counts only. If the event can't be
  written, nothing is served.
- **Permissions.**
  - The manifest grants `activeTab`, `scripting`, `storage` and `http://127.0.0.1/*`.
  - Content scripts run only on Udemy and Claude artifact pages.
  - The extension sees a job site's tab only after Paul clicks its icon.

## Decision

### 1. Chosen: an armed window replaces the code
On the application's page or the handoff's card in the web app, Paul presses "Fill with the
extension". Today this button shows the code.

**What the click does instead.**
- His session arms that one application for 10 minutes.
- Nothing is shown to copy.
- He switches to the job site's tab, clicks the extension, and presses "Fill this form".

**How an arm is made.**
- Only through `POST /applications/fill-arm`, with `auth: "session"`. That means the web app's
  Origin check and the `SameSite=Strict` cookie.
- Only from the button's click handler: never on page load, a prefetch or a GET.
- At arm time the server runs the same checks a grant gets today (`readHandoffPackage`, or
  `checkTarget`).
- Each arm writes an event by `user`.

**One arm at a time.**
- A new arm replaces the old one.
- The arm ends when Paul uses the code flow or marks the application applied.
- Arms live in memory like grants, so restarting the API clears them and Paul clicks again.

**What the popup sends.** `POST /extension/handoff-match` (`auth: "extension"`, body `{ url }`,
4 KB limit).

**What the server serves.**
- Only the armed application.
- Only when the tab's page is one the code flow would fill for it today:
  - for a handoff's deterministic package: an adapter host and the exact host and path of the
    package's apply URL (`fillTarget`, `apps/extension/src/prefill.ts`);
  - for a handoff's label fill: its `fillAt` (ADR-0051);
  - for a by-hand site: `byHandSite`'s host and path (Google's careers applications path);
  - for a Copilot page: its `fillAt` on a site whose terms allow a visit (never SmartRecruiters
    while its `copilotFillAt` is null, NS-488).
- Today only the extension checks these rules, and the server never sees the tab's address.
  Option 1 adds a server copy, held to the extension's by parity tests, as the repo does for its
  other copies.
- The values are the same ones the code flow serves, with every check done again at the moment of
  the read.

**When the arm is used up.** At the first request whose address passes the page rule, before the
later checks run. This works the way `consume` uses up a grant whatever follows.
- A refused re-check or an unwritten audit event (`prefill_unrecorded`) still ends the arm, and
  Paul arms again.
- The audit event is keyed by the arm's id, so one arm can never give two fills or two events.
- Misses don't use the arm up; the lockout caps them.

**What a stolen token gives.**
- Nothing outside a window Paul opened.
- Inside one, the armed application's fill, once, if the thief sends a fitting page address before
  Paul does.
- The address check adds little against such a thief. A company's careers host (where `fillAt` is
  the host alone) or an ATS host can be guessed from the company name in a few tries, inside the
  lockout.
- So the protection is the window itself:
  - It is 10 minutes, five times today's 2-minute grant.
  - In exchange, the code no longer sits in Paul's clipboard.
- ADR-0019's "a leaked token alone reads nothing" stays true except for those minutes.

**A race Paul can see.**
- The web app's button shows the arm's state: "Used by the extension at 3:42 PM" or "Expired".
- A match request for an arm already used writes a distinct `extension.arm_reused` event and a
  warning on Status ("An armed fill was asked for twice").
- So if a thief fills first, Paul's own try tells him, and the thief learns nothing it didn't
  already have.

**What Paul gives up.** A stop at the web app per application, though one he usually makes anyway:
the resume download and "I applied" live there. He no longer copies or pastes anything.

**Why the page rule can be the code flow's.** The arm is the grant. So the match can use the code
flow's page rule (host, or host and posting path), which also covers forms on another path, such
as Workday's `/apply` or Google's application form.

### 2. Rejected: one-click on the token alone, for every application waiting on Paul
The same endpoint, with no arm. It answers for the one application waiting on Paul whose page is
exactly the tab's address. That is either an open handoff whose package approval still verifies,
or an application whose newest stop is `apply_by_hand`, stopped under 14 days ago.

**What a stolen token gives.** A leaked token, plus one page address of such an application, from
Paul's machine:
- **For a handoff:** the package Paul approved for it.
- **For a by-hand or Copilot page:** his whole stored profile for forms (contact details, salary
  expectation, work authorization, sponsorship, location, notice period, start date and every
  answer he approved for the bank). None of it was approved for that application.

One hit on any such page is enough. Since NS-477 nearly every waiting application is such a page,
and their addresses are in Paul's browser history.

ADR-0019's consequence would become: "a leaked token plus one page address of an application
waiting on Paul reads Paul's contact details, factual settings and approved answers; each read is
rate-limited and shown in the feed."

### 3. Not taken: one-click on the token alone, for handoffs only
Option 2 limited to open handoffs whose package approval still verifies, where the fill is what
Paul approved for that application.
- By-hand and Copilot pages keep the code, or use option 1's arm (options 1 and 3 can be combined).
- Handoffs are now the minority of applications, so this saves little of the pasting.

### 4. Not taken: keep the code (ADR-0030)
The safest choice, with today's extra steps.

### Shared rules (written for options 1 to 3; they apply to option 1)
- **Popup only, after the click.**
  - The match is requested only from the popup's "Fill this form" handler. It is never sent from
    the service worker or because a content script sent a message.
  - The popup reads the tab's address after Paul's click.
  - Right before injecting, it reads the address again. It injects only if the address still
    passes the same page rule (for options 2 and 3, normalises to exactly the address it sent),
    into the tab's main frame only.
  - The injected fill checks the page's own address again (`fillForm`'s and `fillByLabel`'s `at`),
    as today. That is the defence against a change between the re-read and the injection.
  - It never presses Submit.
  - No content script runs on a job site. A floating "Fill" button inside the page would need
    host permissions for every job site, and this record doesn't grant them: the manifest and
    `manifest.test.ts` stay as they are.
- **Exact pages (options 2 and 3).** The tab's address and the stored page are compared after the
  same steps on both sides:
  - https only, with no username, password or port;
  - a lowercase host with trailing dots removed;
  - the path without a trailing slash, and the fragment dropped;
  - the query compared too, as sorted name and value pairs, whenever the stored page has one
    (`?gh_jid=123`).

  A stored page whose posting is named only in its query never matches on host and path alone.
  Host and path must be equal: never a prefix or a host alone. Two matching applications are a
  refusal.
- **One answer for every miss.**
  - No match, ambiguous, approval no longer live, stop too old, not armed, switch paused and over
    the limit all return `404 no_match`. The reason is recorded only as the span's outcome code.
  - The server loads every candidate (the armed one, or for options 2 and 3 every application
    waiting on Paul under 14 days old), compares addresses in memory, and runs the same checks
    whatever the result before it answers. That keeps response time from showing a match.
  - With no arm, option 1 runs the same work on one stand-in candidate, so response time doesn't
    show whether an arm exists either.
  - Loopback timing is precise, so the rate limits are what finally bound probing.
  - The token check stays first: a wrong token is still a 401 and counts toward sign-in's limit.
- **Rate limits,** in memory like the grants:
  - at most 6 match requests a minute and 30 an hour, served or not;
  - after 5 misses within 10 minutes, whatever was served in between, nothing is served for the
    next 10 minutes;
  - each lockout writes one `extension.match_throttled` event (actor `system`, counts only), so
    the feed and Status show probing Paul didn't do.

  A lockout can also hold up Paul's own one-click, for example after misses on pages whose
  address differs from the stored one. The code works throughout. The limits reset when the API
  restarts, which only something able to stop Paul's API could cause.
- **Audited before anything leaves.**
  - A served match writes `handoff.prefilled` or `by_hand.prefilled` with `method: "match"`,
    keyed per arm under option 1 and per request under options 2 and 3. If the event can't be written, nothing is served.
  - Its actor is not `user`: nothing proves Paul made a token-only request. It is the extension's
    own actor (`agent:extension`), so the feed says "The extension filled …" and never credits a
    read to Paul that he may not have made.
  - Under option 1, the arm itself is Paul's (by `user`), and the feed shows both.
- **Logging.** No address, host or path goes into an event, span, log or error. The span carries
  the outcome code only, and the body is never logged.
- **A switch that starts paused.**
  - A switch on Status turns matching on. Its name needs a migration widening the switch list,
    and that migration writes a paused row, so nothing answers until Paul turns it on.
  - A switch that can't be read counts as paused.
  - While paused, every match is `no_match`. The code flow stays whatever the switch says.
- **The code flow stays as the fallback.** It needs no change.
- **The model is never in the path.** Matching, normalising and the checks are plain code.

## Alternatives considered
- **`GET /extension/handoff-match?url=`** (as #1285 put it).
  - A read that writes an audit event isn't a safe GET.
  - `server.ts` gives a POST the content-type check and the body limit, and every
    `auth: "extension"` endpoint is a POST.
- **Match on the code flow's `fillAt` without an arm.** On a company's own careers site, `fillAt`
  is the host alone, so a thief would need only the host. That is why options 2 and 3 use exact
  pages, and why option 1 can use `fillAt` only because the arm stands in for the grant.
- **Push the fill into the page when Paul opens it,** with a content script on job sites. That
  needs host permissions for every job site and acts without his click. Rejected for the same
  reasons as ADR-0030's deep link.
- **Bind the token to the browser,** with a non-extractable WebCrypto key that signs each
  request.
  - It would stop a thief who only copied the token string, for example from a backup or a log.
  - It would not stop same-user malware, which can drive the extension or read its storage.
  - It is worth a later look alongside any of the options, not instead of them.

## Consequences
- **Option 1:**
  - no code to copy;
  - one click in the web app, then the extension's icon and "Fill this form";
  - pages on another path (Workday `/apply`, Google's form) work too;
  - a leaked token reads nothing outside the minutes Paul arms, and one fill inside them.
- **Option 2:**
  - two clicks, with no web app;
  - a leaked token plus a page address reads Paul's contact details, factual settings and approved
    answers whenever an application waits on him;
  - each read is rate-limited and in the feed;
  - pages on another path fall back to the code.
- **Option 3:** like option 2 for handoffs only, where a leak reads one approved package. It saves
  little of the pasting.
- **Later code**, for any option, adds:
  - the endpoint, its limits and the paused switch (with its migration);
  - for option 1, the arm endpoint and its `user` event, the arm's state on the button, and
    `extension.arm_reused` with its Status warning;
  - the server's page-rule copy and its parity tests with the extension;
  - `method` and the extension actor on the two `*.prefilled` events;
  - the throttle event with its feed and Status words;
  - the popup's try-match-then-code flow;
  - the rewrite of `.claude/rules/extension.md`'s token rule.

  Each comes with tests that fail without it.

  Content scripts can read `storage.local`, and Chrome's `setAccessLevel` closes only
  `storage.session` to them. So the code should move the token where content scripts can't read
  it, for example into `storage.session` loaded at startup, or into the service worker's
  IndexedDB. The extension's permissions don't change.
