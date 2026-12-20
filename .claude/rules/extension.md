---
paths:
  - "apps/extension/**"
---

# Chrome extension (MV3)

`apps/extension` exists since NS-128 ("Save to Northstar"). Plain TypeScript compiled by `tsc`,
no bundler or framework; `src/chrome.d.ts` types the few Chrome APIs it calls.

- `manifest.test.ts` pins `activeTab`, `scripting`, `storage` and the local API, with no
  LinkedIn host (NS-476). Course sync runs only on an explicit popup click on the active tab.
  Keep the registered Udemy script inert. Claude project sync has its own content script.
  Justify any new permission in the plan.
- Nothing loads a LinkedIn page the user isn't viewing (ADR-0077, superseding ADR-0068). No
  background request, no lookup started from a Northstar page, no host permission for it.
  `no-background-linkedin.test.ts` fails when a source that calls `fetch` names LinkedIn or
  the service worker takes a connection. LinkedIn alerts come from Gmail (ADR-0063).
- On **Save this job**, use a visible, unambiguous **Apply on company website**
  action for the selected posting. Unwrap LinkedIn safety links locally. Keep
  `src/employer-url.ts` in sync with the domain helper and its parity test.
  For bulk saves on supported sites, associate the action with its own card only.
  Keep prohibited list pages blocked.
- "Check my profile" (NS-530 slice 7b): on Paul's own LinkedIn profile tab (`profileTabUrl`:
  `https://www.linkedin.com/in/<name>/`, never a sub-page), only on his click, `readProfileTab`
  (`src/profile-tab.ts`, which loads and sends nothing) runs once in the tab's main frame and
  answers three booleans (headline, About, Featured shown), `not_own` when LinkedIn's owner-only
  "Add profile section" button isn't showing among the top card's buttons (never a link a page
  names so), or `stop`, also when the headline line or the Experience anchor is missing (the
  layout changed: never store a guess). Never return, store or log its words.
  `src/profile-tab-send.ts` sends only those booleans to `POST /extension/profile-tab`, with a
  time limit, and words the answer from its status and count. Keep the two files apart so the
  file that builds a request never names LinkedIn.
- Never store third-party passwords. The handoff opens a pre-filled form in Paul's own session.
- Send the scoped token (`auth: "extension"`, ADR-0019) only to the Northstar API on
  127.0.0.1. Never include it in LinkedIn requests. Treat page content as untrusted data.
- The extension key lives only in `src/key-store.ts`, the extension's own IndexedDB (NS-532,
  ADR-0080): never in `chrome.storage.local`, which every content script can read, and never
  reached from a content script or anything it imports. An older version's copy is moved once
  (`moveOldKey`: on update, browser start or first use; kept until stored; a newer key wins).
  Northstar's address and the GitHub name stay in `storage.local`. `key-store.test.ts` and the
  `chrome.d.ts` type of `storage.local.set` hold both.
- Plain logic (what is captured, the request, the messages) lives in modules with tests;
  `popup.ts` and `options.ts` only wire it to the browser.
- The handoff pre-fill (NS-192) follows ADR-0029 option 2 (Accepted): the extension may read one
  open handoff's approved package only with a one-time, 2-minute grant from Paul's own session;
  the extension token alone reads nothing. Since NS-522 (ADR-0080, accepted option 1) a second way:
  Paul's session arms one application for 10 minutes (`POST /applications/fill-arm`), and
  `POST /extension/handoff-match` (`apps/api/src/fill-match.ts`) serves that one application's
  fill once, only when the tab's address passes the code flow's page rule (`armPageFits` in
  `packages/domain`, held to this extension's `prefillPlan`, `labelFillTarget` and `byHandSite` by
  `one-click-parity.test.ts`: change both together). Outside an arm the token still reads nothing.
  Its limits (6 a minute, 30 an hour, a 10-minute lockout after 5 misses), the single `no_match`
  answer, the `agent:one-click-fill` switch (off until Paul turns it on) and the extension actor
  on its events are ADR-0080's; never loosen one, and never serve through it what the pasted-code
  reads wouldn't (`servePrefill`, `serveByHandValues`), but for the armed job's own title and
  company (`about`), read only after the fill was served, and (NS-523, ADR-0083) the armed
  application's own files (`files`: a handoff's approved resume and cover letter, or a by-hand or
  Copilot application's usable tailored resume), read by their stored hash and hashed again,
  all or none, recorded by role, hash and size on the `*.prefilled` event before they leave.
  The pasted-code reads never carry a file. The popup's "Fill this application"
  (`one-click.ts`, NS-522 slice 2) sends the tab's address only from its own click handler, never
  from the service worker or a content script's message, with a time limit, and fills through the
  pasted code's own steps (`fillPackage`, `fillByLabels`, `fillValues`), which read the tab again
  and check the page before injecting. The pasted code stays under More actions. Since NS-523
  (ADR-0083) the same press then attaches the match's files (`attach.ts`): only on the very tab
  and address the match was asked for (some sites' page rule is the host alone), held to the fill's
  own page rule (`attachTarget`), `attachFiles` injected into the main frame only, in the isolated
  world (so a file no input took never reaches the page), re-checking the page. It puts a file only into the one visible, enabled, empty
  `type="file"` input whose label (its `<label>`s, aria-label or aria-labelledby, or a name in the
  package's `ADAPTERS` `files`) says resume or CV, or cover letter, never both, with an `accept`
  that allows the type, through a DataTransfer, firing `input` and `change` on it alone, then
  reads it back by name and size, once, never retrying. None or two fitting inputs attach
  nothing. Every file not attached is offered in the popup as "Download your … for this job",
  saved through a blob link in the popup's memory (no `downloads` permission). Never write the
  bytes to storage or a log, click an upload button, open a file dialog, or drop a file on the page.
  Since NS-524 a
  multi-page form takes one arm per page (ADR-0080 unchanged): a served match also answers `page`,
  the application's page in the web app, and the popup keeps a tally of each page's counts with that
  link in `chrome.storage.session` (`page-tally.ts`: counts, the link and the tab id only, never a
  value, label, job-site address or name; shown only in the tab it was filled in; forgotten after 2
  hours). "Get the next page ready" and "Mark as
  submitted" only open that page in a new tab after `northstarPage` checks it (http(s), a local
  host, exactly `/pipeline/<uuid>`); Paul arms the next page, or presses "I applied" or "I
  submitted it", there. The extension key never changes an application's status. NS-192's read
  is `POST /handoffs/package`
  with a grant from `POST /handoffs/prefill-grant` (`apps/api/src/prefill.ts`): send the grant,
  never store it, and never widen the read beyond that one handoff. Never add an `auth: "extension"`
  endpoint that reads Paul's data without an accepted ADR. The fill sets only fields the ATS
  adapter maps, on Paul's click, on the adapter's own host, never submit, never the challenge.
  Since slice 4 (ADR-0030) the grant arrives as a code Paul pastes into the popup
  (`prefill-run.ts`: `<handoffId>.<grant>`, held in memory only, the field cleared after each
  try). Re-read the tab's URL right before injecting, inject into that tab id's main frame only
  (`frameIds: [0]`), and let `fillForm` re-check the page's host and path (`fillTarget`). The code
  shape is shared with `apps/web`'s `prefillCode`: change both together. `ADAPTERS` mirrors the
  gateway's adapters, and `packages/gateways`' `apply/prefill-parity.test.ts` fails if they differ:
  change both together. Turbo hashes only the gateways package for that test, so after changing the
  extension's table run it with `--force` (CI always does).
- The by-hand fill (NS-402, ADR-0048, amending ADR-0029/0030 for sites Paul applies to himself):
  `by-hand.ts`. The popup routes a pasted code by the active tab: a by-hand site's tab
  (`byHandSite`, a copy of `packages/domain`'s held equal by `by-hand-parity.test.ts` there:
  change both together, and run that test with `--force` after changing the extension's copy,
  as for the gateways one) goes to `POST /applications/by-hand-values`, any other to the handoff
  read. It fills only by exact label (after `fillByLabel`'s normalizing) on the answer's own site,
  in the main frame, after re-checking the host and (on Google) the careers path inside the page.
  It never fills a box already typed in, a password, a file, a hidden field or a button, never a
  label sent with two values, and never submits. Never match labels loosely or by a model
  (ADR-0048).
  Since NS-512 it also (all in `fillByLabel`, held by `by-hand-fill.test.ts` in real Chromium):
  - ticks a checkbox only with a sent answer for it (a lone box's yes, or the one box of a
    group its legend's answer names), by clicking that box only, read back, never unticking. An
    unanswered box that is required or reads as terms, consent, EEO or marketing goes to
    `needsClick`.
  - fills a text-box ARIA dropdown by typing the answer, then pressing the one `role="option"`
    of its own `aria-controls`/`aria-owns` listbox whose text equals it, within 2 s. It never
    presses Enter, the highlighted row, a row that is or holds a link or button, or a dropdown
    that isn't a text box (that one goes to `needsClick`). With no single match it clears what
    it typed.
  - fills date controls only from the server's `positions` (Paul's official employment record),
    inside the section whose employer box already holds that employer. It never invents a day
    and leaves a current job's end empty.
  - never touches a control whose label reads as a human or sign-in check (a best-effort English
    word list: robot, CAPTCHA, verification or one-time code, MFA), whatever was sent.
  - presses no dropdown row inside a link, button or label, waits at most 5 s in all, and fills
    no date in a section holding a school box or when more employer boxes are filled than jobs
    stored. ADR-0084 (accepted) amends ADR-0048 and ADR-0051 for these fills.

  The popup lists `needsClick` (at most 10 labels of 80 characters) as text.
  Since NS-411 (ADR-0051) the handoff read may answer `fill: "by_label"` for a general filler
  handoff. Those values are filled the same way, only on a tab that `labelFillTarget` accepts:
  https on the default port, exactly the server's `fillAt.host`, and under its `pathPrefix` when one
  is given (Ashby's shared host). Never compute where to fill in the extension; take it from the
  answer.
- The capture request carries a time limit (`CAPTURE_TIMEOUT_MS`, 5 min, NS-176); any new request
  from the extension needs one too (RES-005).
- Plain words (NS-304, #493): the popup, the options page and every message Paul sees use
  everyday words. Paul sees the token as his "extension key", the API as "Northstar", and
  handoffs and packages as "the application" and "Northstar's answers". There is no status code
  on screen. `src/plain-words.test.ts` reads every visible string in `src/*.ts` and
  `static/*.html` and fails on the web app's `BANNED` list plus "token", "grant", "handoff" and
  "approval". Its reader is a copy of `apps/web/src/plain-words.test.ts`'s: change both together.
  Since NS-305 a refused or failed save is worded from its status alone, never from the server's
  `reason`, in the same sentences as the API's `CAPTURE_REASONS` (`apps/api/src/capture.ts`, which
  never sends the ingest step's terminal text either); the same test also reads that API file
  (`SERVER_FILES`).
- "Save every job on this page" (NS-329): the reader (`readJobCards`, `src/cards.ts`) runs only
  on Paul's click, once, in the tab's main frame, on the page as it is. Never scroll, page, open a
  link or tab, or leave a timer or listener on the page. Cards are untrusted: the server
  (`/jobs/capture-list`) leaves prohibited sites unread, reads only a known ATS's own API and saves
  anything else from the card's text, and answers counts only. Keep its limits (50 cards, 1,000
  characters, 300 for a title) equal on both sides. `listPageAllowed` holds a copy of `termsFor`'s
  prohibited sites; `packages/sources`' `terms-parity.test.ts` fails if they differ: change both
  together (run it with `--force` after changing the extension's copy).
