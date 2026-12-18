# History: apps/extension

Moved word for word from AGENTS.md by NS-471: what each ticket built, grouped by area.
 Every rule written here still applies; AGENTS.md summarises the main ones.
Where the two disagree, AGENTS.md and the code win.

- `apps/extension/` (NS-128): "Save to Northstar", a Chrome MV3 extension compiled by `tsc` (no
  bundler or framework). Permissions include `activeTab`, `scripting`, `storage`, the local
  API and `https://www.linkedin.com/*` for Check now (ADR-0068). On Save this job it reads
  the visible page and posts it to the API's
  `POST /jobs/capture` with its own token (`NORTHSTAR_EXTENSION_TOKEN_SHA256`, `auth:
  "extension"`, which never opens a session endpoint). Scoped LinkedIn saves follow ADR-0069.
  The separate Check now recovery of saved employer postings follows ADR-0070 below.
  For other captures the API reads the link only for a known
  ATS (`detectAts`), through the same path as `jobs add <url>`; every other page is saved from its
  text (untrusted, the `job-extract` route only), so the server never fetches a host the page's
  owner controls. Since NS-186 a capture that saves a job runs a Fit Score pass (`scorePending`) before
  it answers; a scoring failure never fails the capture. Fresh-job alerts for it come on the next
  `jobs score` or poll pass. Since NS-304 everything it shows is in everyday words (an "extension
  key", never a token, handoff or package; `src/plain-words.test.ts`), and `pnpm keys` calls its
  token the "Extension key" too.
  Since NS-329 also "Save every job on this page", on Paul's click only: `readJobCards`
  (`src/cards.ts`, injected into the tab's main frame once, no scrolling, paging, opened links or
  timers; manifest unchanged) takes up to 50 visible job links (a job site's posting, or a path
  with a job word and more) with the link's text and its card's text (≤ 1,000 characters), shows
  "Save 23 jobs from this page", and a second click posts them to the API's
  `POST /jobs/capture-list` (`auth: "extension"`, 1–50 cards, 512 KiB, `apps/api/src/capture-list.ts`;
  one list at a time, a second gets `409 busy`). A list page on a prohibited site isn't read at
  all (`listPageAllowed`), and the reader takes https links only and looks at no more than 2,000.
  The server handles cards one at a time: a prohibited site (`termsFor`) or non-https link is left
  out unread; a known ATS link goes only through `ingestUrl` (never saved from the card's text,
  which is the list site's words); anything else through `ingestText` from the card's text only
  (never fetched, one model call a card); a `HeldBack` stops the list, no new card starts after
  4 minutes (the popup waits 10), and one scoring pass runs at the end. It answers counts only (saved, already saved,
  left out, not jobs, failed, not tried, why it stopped), worded by `listMessage`.
  Since NS-512 (ADR-0086, then numbered 0080 and proposed) the label fill also ticks a checkbox only with a sent answer
  (clicking that box, never unticking), picks the one equal row of a text-box dropdown's own listbox
  (never Enter or the highlighted row, never a row inside a link or button, 5 s in all), and fills
  date, month and split Month/Year controls from `positions` (the official employment record's
  employers and dates, served by `by-hand-values`) only inside the row whose employer box names
  the job. What it leaves for Paul comes back as `needsClick` and the popup lists it. Real-Chromium
  fixtures in `src/by-hand-fill.test.ts` (Workday, Oracle, iCIMS, SmartRecruiters, Workable and a
  custom form) run behind the NS-491 proxy guard.

NS-522 (ADR-0080, accepted option 1: the armed window). Slice 1 (#1324) added the server side: a
session arm (`POST`/`GET /applications/fill-arm`) and the extension's match
(`POST /extension/handoff-match`) with its limits, single `no_match`, audit as `agent:extension`
and the `agent:one-click-fill` switch, off until Paul turns it on. Slice 2 added "Fill with the
extension" in the web app (it arms; the one-time code stays underneath) and the popup's "Fill this
application" (`one-click.ts`), which sends the tab's address only from its click handler and fills
through the pasted code's own steps, naming the job it filled. The pasted code stays under More
actions.
