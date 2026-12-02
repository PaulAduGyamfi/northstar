# NS-329: Save every job on this page from the browser extension

Status: draft
Issue: #582 (Parent: #493, Paul's beta launch; words held to #574's standard).
Requirements: SRC-002 (extension capture), SRC-006 (dedupe), SRC-001 (a job without a title or
company is a draft).
Rules that apply: ADR-0003 (no background scraping; prohibited sites), ADR-0002, AGENTS.md
"Untrusted text is data", `.claude/rules/gateways.md`, #574 (everyday words).

## Why

Paul browses job lists (sites like Jobright), and today the extension saves one posting at a time.
He wants one click to save every job the list shows.

## Behavior

**Popup.** Under "Save to Northstar" there is a second button, "Save every job on this page".

1. Paul clicks it. The extension reads the page in his tab once, as it is now (`activeTab` and
   `scripting`, the same as today). It never scrolls, pages, opens a link, opens a tab or sets a
   timer on the page. The manifest does not change.
2. The reader (`readJobCards`, injected, self-contained) picks the visible links that look like a
   single job: a known job-site host (the hosts `detectAts` reads), or a path with a job word
   (`job`, `career`, `position`, `posting`, `opening`, `vacancy`) followed by something more, so a
   menu's "Jobs" link is skipped. For each it takes the link, the link's own text as the title,
   and the text of its card: the largest enclosing element, at most 6 levels up, that holds no
   other job link and at most 1,000 characters of text. Only https links count, fragments are
   dropped, links are deduped, it looks at no more than 2,000 links, and it stops at 50 jobs.
   On LinkedIn, Indeed, Glassdoor, YC or Work at a Startup the list isn't read at all ("Northstar
   doesn't read job lists on this site. Open a job and use Save to Northstar there.").
3. Nothing found: "Northstar didn't find any jobs on this page. Try it on a page that lists jobs."
   Otherwise the button becomes "Save 23 jobs from this page", with "Northstar found 23 jobs on
   this page. Check it's the list you want, then save." A second click sends those cards, held in
   the popup's memory only.
4. The answer is counts only, in short sentences: "Saved 18 new jobs. 5 were already saved." A
   repeat says "Nothing new: all 23 were already saved." Left-out sites, cards that weren't jobs,
   failures and a stop each get their own sentence with what to do.

**Server: `POST /jobs/capture-list`** (`auth: "extension"`, 512 KiB body, 1–50 items of
`{ url ≤ 2048, title? ≤ 300, text 1–1,000 after trim }`). One list at a time: a second list
while one is saving gets `409 busy` ("Northstar is still saving another list…"). Items run one at
a time, in order:

- the same URL twice in one list is handled once;
- a link that isn't https, or is on a `prohibited` site (LinkedIn, Indeed, Glassdoor, YC, Work
  at a Startup: `termsFor`), is left out and counted as `leftOut`; nothing is read or saved;
- a known ATS link (`detectAts`) goes through `ingestUrl` (the ATS's own public API), exactly as
  `/jobs/capture` does, and only so: if the job site doesn't answer it counts as failed and the
  next click tries again. Its card's text is never saved under that link, because the text is the
  list site's words and would become that job site's posting (its form, and a Fit Score the Gate
  reads);
- anything else is saved from the card's text only, through `ingestText` and the `job-extract`
  route behind its switch, breaker and the spend cap. The server never fetches that host;
- `created` counts as saved; `merged` and `unchanged` as already saved (ingest's own dedupe: same
  URL, same ATS posting, or the same role); `not_a_job` as not a job; `refused`, `failed` and any
  thrown error (named by class on the span) as failed, and the list goes on;
- a `HeldBack` stops the list: the rest are `notTried`, `stoppedBy: "paused"`;
- after 4 minutes no new item starts (the extension waits 10, enough for a last card's worst
  model call and the scoring pass): the rest are `notTried`,
  `stoppedBy: "time"`, and a second click finishes them;
- one Fit Score pass runs at the end when anything was saved or merged.

The answer is `{ saved, alreadySaved, leftOut, notJobs, failed, notTried, stoppedBy }`: never a
job id, title, URL or reason text.

## Acceptance criteria

- [ ] `readJobCards` on a synthetic list page (a stand-in DOM, `example.com` names) returns each
      visible job card's link, title and card text; skips hidden links, menu links, fragments and
      duplicates; stops at 50.
- [ ] The popup's words for found, none and the result, held by the plain-words test.
- [ ] `/jobs/capture-list` over a real http server with fake ingest ports: ATS links by link,
      others by text; a second identical call saves nothing new; prohibited links are counted and
      never reach a port; a held-back call stops the list; the time budget stops it; one scoring
      pass at the end; the extension key is required; 51 items are refused.
- [ ] `/verify` green for `apps/extension` and `apps/api`.

## Failure modes

- Northstar not running, a wrong key, too many tries: the same sentences as the one-page save.
- AI help paused (switch, breaker, spend cap): the list stops; "N weren't saved because
  Northstar's AI help is paused. Try again later."
- One posting's read fails: counted, the rest go on.
- A slow list: no new item starts after 4 minutes; Paul clicks again. If the popup stops waiting
  anyway, it says Northstar is still saving (never that it isn't running), and while saving it asks
  Paul to keep the window open.
- A second list while one is saving: `409 busy`, "Northstar is still saving another list. Wait a
  minute, then try again."
- Cost: each card off a known job site is one `job-extract` call (a `fresh` route, ADR-0021), so
  one click can make up to 50; one list at a time keeps that from running in parallel.

## Observability

The `api.request` span gets `capture_list.items`, `.saved`, `.already_saved`, `.left_out`,
`.not_jobs`, `.failed`, `.not_tried`, `.stopped_by` and a thrown error's class. Each saved job
already emits `job.ingested` or `job.merged` through `saveIngestedJob`, and each model call its
`llm.call` span.

## Out of scope

Scrolling or paging the list, reading each job's own page, a per-job list in the popup, a new
draft-only job state.

## Decisions made without Paul (ADR-0016)

- **Ready when complete, not always a draft.** The issue says card-text jobs are saved "as a
  draft". Drafts aren't shown anywhere in the app yet (only `jobs list`), so forcing one would
  hide what Paul just saved, and a forced-draft state needs a schema change. Card text goes
  through the existing text path instead, as a one-page capture of the same text would: a draft
  when the card names no title or company (SRC-001), otherwise a ready job on Jobs. A card-text
  job has no Greenhouse source, so the package step stops at `no_ats_source`: nothing can be sent
  from one.
- **A new endpoint**, not a paced loop over `/jobs/capture`: one request, one scoring pass, one
  time budget, and prohibited links refused on the server.
