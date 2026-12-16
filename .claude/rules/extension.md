---
paths:
  - "apps/extension/**"
---

# Chrome extension (MV3)

`apps/extension` exists since NS-128 ("Save to Northstar"). Plain TypeScript compiled by `tsc`,
no bundler or framework; `src/chrome.d.ts` types the few Chrome APIs it calls.

- `manifest.test.ts` pins `activeTab`, `scripting`, `storage`, the local API and
  `https://www.linkedin.com/*` for Check now. Keep the local Northstar content script
  separate from Udemy and Claude progress sync. Justify any new permission in the plan.
- ADR-0068 permits one LinkedIn lookup run per trusted Check now click on local Activity
  or Jobs. Recheck the top frame, exact local origin and route. Require the initiating
  session's scan ID and the extension key for `/jobs/linkedin/resolve`. Construct URLs
  from API-issued numeric IDs only. Use background requests without tabs or redirects.
  Verify posting metadata in inert HTML. Stop on cancellation, sign-in or challenge.
  Never click Apply or start lookups on a timer. ADR-0069 permits the selected
  posting's description, title, company and location alongside its validated employer
  link. Never send unrelated text or a page dump to Northstar during a check.
  Under ADR-0070, only an issued ID with `hasCompanyLink: true` may return
  details without a fresh Apply link. Send `url: null` for API revalidation.
  A single matching JobPosting in the static response can supply a description.
  Never use structured data for the Apply URL or visit the employer from Chrome
  during the check. Saved employer reads belong to the API.
- On **Save this job**, use a visible, unambiguous **Apply on company website**
  action for the selected posting. Unwrap LinkedIn safety links locally. Keep
  `src/employer-url.ts` in sync with the domain helper and its parity test.
  For bulk saves on supported sites, associate the action with its own card only.
  Keep prohibited list pages blocked.
- Never store third-party passwords. The handoff opens a pre-filled form in Paul's own session.
- Send the scoped token (`auth: "extension"`, ADR-0019) only to the Northstar API on
  127.0.0.1. Never include it in LinkedIn requests. Treat page content as untrusted data.
- Plain logic (what is captured, the request, the messages) lives in modules with tests;
  `popup.ts` and `options.ts` only wire it to the browser.
- The handoff pre-fill (NS-192) follows ADR-0029 option 2 (Accepted): the extension may read one
  open handoff's approved package only with a one-time, 2-minute grant from Paul's own session;
  the extension token alone reads nothing. Since slice 2 that read is `POST /handoffs/package`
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
  It never fills a box already typed in, a password, a file, a hidden field, a checkbox or a
  button, never a label sent with two values, and never clicks or submits. Never match labels
  loosely or by a model (ADR-0048).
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
