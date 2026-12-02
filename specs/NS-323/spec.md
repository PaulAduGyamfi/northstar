# NS-323: Paste a job link in the app

Status: in progress
Requirements: SRC-001 (add a job from a link), SRC-002, S1 (docs/00-vision.md), #574's UI standard
Rules that apply: ADR-0003 (terms, no scraping of prohibited sites), `.claude/rules/web.md`,
`.claude/rules/gateways.md` (safeFetch), NFR-SEC-004 (page text is untrusted data)

## Why
Paul can only add a job by the browser extension or the `jobs add` command. A beta user should be
able to paste a job's link straight into the app (#569, parent #493).

## Behavior
- The API's `POST /jobs/add` (session only, `apps/api/src/add-job.ts`) takes `{ url, text? }`:
  - a link that isn't an https or http link answers `bad_link`;
  - a link on a site that needs a sign-in (LinkedIn, Indeed, Glassdoor: `termsFor` says
    `prohibited`) is never read: without text it answers `needs_text` with `signIn: true`, and with
    the description Paul pasted it saves from that text only (`ingestText`, the `job-extract` route
    behind its switch), the same as `jobs add --text`;
  - a known job site's link (`detectAts`) is read through that site's own public API
    (`ingestUrl`, the same path as `jobs add <url>` and the extension's capture); if that read is
    refused or fails, it falls back to Paul's pasted text when given, else answers `needs_text`;
  - any other link is never fetched by the server: without text it answers `needs_text`, and with
    text it saves from the text only. (A decision against the issue's "then the page's JSON-LD":
    the server never fetches a host the page's owner controls, as the capture endpoint already
    rules, because that owner controls its DNS.)
  - After a save it runs one Fit Score pass, then answers the job's id, title and company (through
    `postingText`), its fit score and band, and `prepares`: true when the band is `queue` and the
    job pipeline is on (Paul's setting, else `WORKER_JOB_PIPELINE`, NS-319).
  - A kill switch or breaker holding the model back answers 503 `paused`. Nothing about the page's
    text or the ingest step's own reason reaches the browser.
- The web app: a "Paste a job link" box on Jobs and, while the activity feed is empty, on Today
  (`app/jobs/add-job-form.tsx`, words in `src/add-job.ts`). After a save it shows the job's title,
  its match score, and "Northstar will prepare an application" when `prepares`; in the queue band
  with the pipeline off it offers "Prepare an application" (the existing queue button). When the
  server asks for text, a "Paste the job description" box appears, with a plain sentence for
  sign-in sites.

## Acceptance criteria
- [ ] The endpoint answers 401 without a session and never calls a port.
- [ ] A known job site's link saves through `byUrl` and scores; a second paste says it was already
      saved.
- [ ] A LinkedIn link without text answers `needs_text` with `signIn: true` and calls no port; with
      text it saves through `byText`.
- [ ] Any other link without text answers `needs_text` and calls no port.
- [ ] A held-back model answers 503 `paused`.
- [ ] The page's words pass the plain-words and readability tests; screenshots at 390 and 1280.

## Failure modes
- The job site's API doesn't answer: with text, the text is used; without, Paul is asked for it.
- The model is paused: "Northstar's AI help is paused right now. Try again later."
- Scoring fails: the job is saved, and the answer has no score.

## Observability
The ingest path's own events (`job.created`, …) and the `api.request` span with the outcome.

## Out of scope
Reading non-job-site pages from the server; batch adding (NS-329 covers the extension's list).

## Open questions
None.
