# History: packages/sources and adding jobs

Moved word for word from AGENTS.md by NS-471: what each ticket built, grouped by area.
 Every rule written here still applies; AGENTS.md summarises the main ones.
Where the two disagree, AGENTS.md and the code win.

- `packages/sources/` (NS-114): adding a job from a link (SRC-001). A safe fetcher (https only,
  public addresses only on every redirect, 2 MB, 15 s), the Greenhouse, Lever, Ashby and Workday
  public job APIs, schema.org JSON-LD, and only then the `job-extract` route with a provenance
  check. Each source declares its terms status. The server never fetches LinkedIn, Indeed or
  Glassdoor (ADR-0003). ADR-0068 covers a browser-only lookup. Deterministic dedupe (SRC-006).
  Jobs and their sources live in `packages/db`
  (`job`, `job_source`, `job-write.ts`).
  Since NS-115 also board polling (ADR-0015: a plain scheduler, no Temporal yet): a watchlist of
  company boards (`company_watch`, `watch-write.ts`) on Greenhouse, Lever, Ashby,
  SmartRecruiters and Workable, read one request per board (`boards/`), with `pollDue`
  (`poll.ts`) saving new postings through the same path as `jobs add`, per-board backoff and
  quarantine, and fresh-first order (`queue.ts`). Since NS-374 item 33 a quarantined board is
  probed on its own once a day (once a week when its last answer was gone), under its switch and
  breaker, and a probe that works puts it back (`source.retried` by `system`). Since NS-298 (slice 3) also in the app: the
  API's `GET /settings/companies` and `POST /settings/companies/add|remove|retry` (session only,
  `apps/api/src/watches.ts`, through `watch-write.ts`): a pasted link is checked by `detectBoard`
  (the `jobs watch add` check, exported by `packages/sources`; refused as `400 not_a_board`, never
  the link), with a tier of 1–3; a list gives each board's kind, name, tier, status, minutes since
  its last read and jobs found, never its error. Feeds stay with `jobs watch add --feed`. The web
  app's "Companies to watch" (`/settings/companies`, `src/company-watch.ts`), listed on `/settings`.
  Since NS-260 also Workday career sites (board `<tenant>.wd<N>/<site>`): one POST to the site's
  public job search (`/wday/cxs/<tenant>/<site>/jobs`, `safeFetch`'s `json` option; a POST never
  follows a redirect) reads its first 20 postings in Workday's order, with title, place, remote
  kind and posted date but no description, ids scoped by tenant as `jobs add` reads them, behind
  `source:workday`.
  Since NS-374 item 30 Workday and SmartRecruiters boards are read page by page (the same request
  with the next offset while the last page was full: at most 10 pages, 200 and 1,000 postings; a
  later page that fails ends the paging with what was read; discovery's check reads one page,
  `firstPageOnly`), and each posting carries a `detail` reference from the list's own checked
  fields. The poll reads a posting's description (`readPostingDetail`, `boards/details.ts`:
  Workday's job JSON, SmartRecruiters' public posting API) only for a posting it will save, at
  most `MAX_DETAIL_READS` (20) a board a pass (the rest wait, unsaved, for the next poll); after
  one details read fails, the board's other new postings that pass are saved without one. Only the
  board read reports to the breaker. The board-poll lease is renewed before each details read (a
  lost one stops the board), and a found board is still read one page a poll.
  Since its backfill (#794) the jobs saved before that with no description are read again: the
  worker's board poll, after reading drafts again and before scoring, runs `backfillDescriptions`
  (`packages/sources`, `boards/backfill.ts`): at most `BACKFILL_PER_PASS` (2) ready Workday or
  SmartRecruiters jobs with no description and no attempt (`readDescriptionGaps`, `packages/db`,
  `description-backfill-write.ts`), each detail reference rebuilt from the stored link by `detectAts`
  (`detailOf`), read through `readPostingDetail` behind the `source:<ats>` switch and its own breaker,
  `source:<ats>:details` (`detailsBreaker`; Status says "Reading job descriptions from …"), so it
  can never pause Paul's own boards; a link whose API isn't its source's ATS is final, unread. A
  posting that answered (a 4xx, no text, an unknown shape, a link no API reads, a permanent
  refusal) is final; no answer, 429 or 5xx counts against that breaker and stops the pass, and is
  final only after failing on `MAX_READ_FAILURES` (3) UTC days (counted in the worker process; a
  job that failed today waits for tomorrow), so one stuck posting never blocks the rest (`DetailUnavailable` now carries the posting's status, Workday's through
  `workday()`'s optional `onStatus`). A pass looks at up to `BACKFILL_LOOK_AT` (10) jobs, so a
  paused ATS never starves the other.
  `recordDescriptionRead` fills the description only while the job has none, once per job by
  `system` (`job.description_read` or `job.description_read_tried`, keyed `job:<id>:description_read`;
  the ATS and a code only), and the job is scored again in the same pass. A step that throws is a
  `backfill_pass_failed` letter a day, never a failed poll.
  Since NS-282 (slice 1, #460) also the monthly Hacker News "Ask HN: Who is hiring?" thread, a
  watch of kind `hn_hiring` (`company_watch.ats` takes `WATCH_KINDS`: the ATSs plus `hn_hiring`,
  migration 0112; a feed's jobs have no ATS). `boards/hn.ts` makes two requests to HN's public
  Algolia API (`hn.algolia.com`, terms `official-api`): the newest thread by `whoishiring`, then
  its comments. Each top-level comment is one posting at `news.ycombinator.com/item?id=<id>`, with
  its time and its text as the description; replies, deleted and dead comments are skipped. Plain
  code reads only HN's first-line convention (`readHead`: company first, the first field naming a
  role as the title, a place), and a comment that doesn't follow it is saved as a draft. No model
  reads it. Behind `source:hn_hiring`. Since slice 2 (migration 0113) also an RSS 2.0, Atom or
  JSON Feed Paul names, a watch of kind `feed` (`jobs watch add <feed-url> --feed --tier N`;
  `detectFeed`: https on the default port, no credentials, not an ATS board or HN, not a
  prohibited site, the canonical URL as the board). `boards/feed.ts` reads it in one `safeFetch`
  (XML through `fast-xml-parser@5.12.1`, Paul's choice: entities never expanded, a DOCTYPE
  refused). Each item with an https link not on a prohibited site is one posting, with its date
  and body (`cleanHtml`), and its title read by `readTitle` ("Role at Company", "Company: Role";
  since NS-363, only when neither fits, "Company - Role", "Company is hiring a Role" and "Role |
  Company | Place"; since NS-364 never with a known place as the company, `isKnownPlace`, a
  whole-field match on a fixed list in `boards/text.ts`); anything else keeps no company and is
  saved as a draft. Since NS-363 an HN
  first line with no `|` is split by spaced dashes (never ` / `), refusing lines that read as a
  sentence. Since NS-410 an HN line with no `|` also splits on a spaced `•` or `·`, under the dash
  line's rules, and a first field "Role at Company" or "Company is hiring [a|an] Role" (also "is
  looking for", "seeks") is read when exactly one form fits, the company reads as a name
  (`nameLike`: no comma, team, determiner or lowercase word but `&`, `and`, `of`) and isn't a role,
  mode, place or hiring talk, and the title isn't prose (`TITLE_PROSE`), hiring talk or a slash
  list (`leadForm`, `hn.ts`). A feed title also reads "Role @ Company" with the later forms'
  company rules and `nameLike`, and "is looking for" and "seeks", whose company must read as a name
  too ("is hiring" keeps NS-363's rules; `splitAt`, `HIRING`, `text.ts`). No model reads it. The text rules HN and
  feeds share are in `boards/text.ts`. Behind `source:feed`. Since NS-374 item 32 the worker's board poll reads such
  drafts again before scoring (`completeDrafts`, `packages/sources`, `drafts.ts`; only with a
  Claude key, `draftExtractStep` in `wiring.ts`): up to `DRAFTS_PER_PASS` (5) drafts with a
  description that were never tried (`readExtractableDrafts`, `packages/db`) go to the
  `job-extract` route with their stored text, behind `agent:job-extract`, the breaker and the spend
  cap, at most `MAX_DRAFT_EXTRACTS_PER_DAY` (30) `job-extract` calls a UTC day. Only a title and
  company `checkJobProvenance` finds in the text fill a field the draft lacks
  (`recordDraftExtract`, once per job by `system`: `job.draft_completed` or
  `job.draft_extract_tried`, keyed `job:<id>:draft_extract`). A held-back or unanswered call
  records nothing; a step that throws is a `drafts_pass_failed` letter a day. Since NS-288 (#477, slice 3 decided
  as "won't read") every YC host but `news.ycombinator.com` and every Work at a Startup host
  are `prohibited` in `terms.ts` (which also reads a host's trailing dot away): their terms haven't been read and Work at a Startup needs a
  sign-in, so `jobs add`, watches and feed item links refuse them and Paul saves a posting himself
  (`jobs add --text`).
  Since NS-317 (#561, slice 1) also automatic company discovery:
  - `boardsIn` (`boards/discover.ts`, plain code, no request or model) reads a saved posting's URL,
    apply link and description (untrusted) for Greenhouse, Lever (not its EU host), Ashby,
    SmartRecruiters, Workable and Workday board or posting links. Each becomes its whole board
    through `detectBoard` and `detectAts`; never the HN thread or a feed. At most 10 boards a
    posting.
  - `ingest.ts` hands them to an optional `discover` port after a posting is created or merged.
    That covers `jobs add`, extension captures, board polls, HN and feeds. A failure never fails
    the save; its class goes on the span (`northstar.discover.error`, `DiscoveryFailed` when a
    board couldn't be stored). Links over 2,000 characters are never parsed.
  - `dbDiscover` binds the port to `discoverBoard` (`packages/db`, `watch-write.ts`). Under the
    candidate's row lock it adds a tier-3 watch with origin `northstar` (a `source.discovered`
    event; feed "Northstar found a company's job list in a job posting and started checking it
    every hour").
  - At most `DISCOVERY_DAILY_CAP` (10) are added a UTC day. A board found once is never added
    again, even after Paul removes it: the append-only `board_discovery` log (migrations
    0119–0120).
  - Wired in the `jobs` CLI, the API and the worker's board poll.
  - Since slice 2 Companies to watch marks them: `GET /settings/companies` gives each board
    `foundByNorthstar`, and the page says "Northstar added this one…" (`foundLine`) under it, plus
    one line about discovery (`DISCOVERY_NOTE`, `apps/web/src/company-watch.ts`). Remove works the
    same as for Paul's own.
  Since NS-330 (#590, slice 1) also a reader of Common Crawl's public URL index
  (`boards/common-crawl.ts`, plain code): `newestCrawl` (`collinfo.json`, a `CC-MAIN-YYYY-NN` id),
  then `crawlBoards` per fixed ATS host pattern (`CRAWL_PATTERNS`): the page count, then at most 3
  pages a run from a start that moves with the UTC day (`pagesToRead`). Each JSON line's URL is a
  name only, turned into a board by NS-317's `boardOf` and never fetched. Behind the
  `source:commoncrawl` switch and breaker; an answer that ends on another host is never parsed.
  `termsFor` declares the host `official-api`: Paul read Common Crawl's terms and found them fine
  (#593). Since slice 2 its caller is `jobs discover` (`discover-cli.ts`, `boards/seed.ts`), off
  until `DISCOVERY_SEED=on`, paused by the `source:discovery` switch, and asking for job titles
  first. `seedBoards` drops boards discovery ever logged or Paul watches (`readKnownBoards`,
  `packages/db`, read-only), then checks at most 200 a run with one `listBoard` read each, behind
  that ATS's `source:<ats>` switch and the found boards' breaker, at least 1 s apart per ATS. A board is kept only
  when a posting matches Paul (`matchesPaul`: a title sharing a word with one of his, a place not
  known to be wrong), and it is added through `discoverBoard` at `SEED_DAILY_CAP` (100, the same
  daily count as discovery from postings), with `via: "crawl"` on its `source.discovered` (feed
  "…in a public web index…"). A board that is gone or answers in an unknown shape is the ATS
  answering (`atsAnswered`, `boards/types.ts`) and never counts against a breaker; boards of a
  paused ATS are skipped and counted. Nothing read during a check is saved; it prints counts only.
  Since NS-382 (#803, Paul on #794) the worker runs it too, once a day: `discoverySeedWorkflow`
  (`apps/worker/src/workflows/discovery-seed.ts`, on `pipeline`, continuing as new after 100
  passes, always started by `ensureLoops`) runs `seedFromIndex` (`src/activities/discovery-seed.ts`,
  ports `discoverySeedPorts` in `wiring.ts`, the same `seedBoards` binding as `jobs discover`).
  Each pass reads the new feature setting `discovery_seed` ("Find new companies through a public
  web index", `discoverySeedOn`): Paul's stored value, else `DISCOVERY_SEED`, else **on**, the one
  switch on by default; off, the pass reads nothing, and a paused `source:discovery` is an `off`
  pass on Status. It answers counts and a status code only, heartbeats, runs one pass at a time
  per candidate, and a pass failing its 3 attempts is a `jobs.discover` dead letter (one per run).
  `seedBoards` now asks `source:discovery` and its caller's optional `stillOn` (the worker binds
  Paul's setting) before each board, so a pause stops a run under way (`pausedMidRun`, the rest
  left for a later run). A `DISCOVERY_SEED` other than `on` or `off` stops the worker at start,
  since a typo would otherwise read as on.
  Migration 0142 adds the key to `feature_setting` and the loop to `worker_loop_pass`.
  Since slice 3 `pollDue` reads Paul's due boards first, then at most `FOUND_POLLS_PER_PASS` (5; a pass a
  minute, so at most 300 an hour)
  found ones (`deferred` counts the rest), and a found board saves only postings `matchesPaul`
  keeps (nothing before Paul has preferences; the store's `preferences` port). Found boards, and
  seeding's checks, use their own breaker per ATS, `source:<ats>:found` (`foundBreaker`; Status
  says "New jobs from companies Northstar found on …"), under the same `source:<ats>` switch, so
  nothing a found board does can pause Paul's own boards; a gone board or our own refusal doesn't
  count against it either.
  Since NS-357 slice 4 a board that is gone for good (`boardGone`, `boards/types.ts`: a 404 or 410,
  or a safe-fetcher refusal every poll gets; never the HN thread) is quarantined on its second
  failure in a row (`GONE_QUARANTINE_AFTER`) instead of after `QUARANTINE_AFTER`, and a feed's
  error carries its status. Since its breaker follow-up (Paul, 2026-12-09: "Stop counting it") a
  gone board, Paul's own too, never counts against its `source:<ats>` breaker; a failure that may
  pass (no answer, 429, 5xx) still does.
  Since slice 4 Companies to watch says how many companies Northstar found and offers "Stop
  finding new companies" (or "Start…"): the API's `GET /settings/companies` adds `foundCount` and
  `discoveryOn` (the `source:discovery` switch), and the page flips it through
  `POST /system/kill-switches` with a fixed reason (`DiscoveryToggle`,
  `apps/web/src/company-watch.ts`). Paused, `dbDiscover` adds nothing from postings either (as
  seeding already didn't), asking the switch before each board so a stop holds back the rest of a
  run; a switch it can't read adds that board nothing and counts it failed.
  Boards already found keep being checked until Paul removes them.
  Since NS-116 also fit scoring (`fit/`): versioned search preferences (`search_preference`) and
  a Fit Score per ready job (`fit_score`, `fit-write.ts` in `packages/db`) computed by plain code
  (no model): requirements matched to experience atoms by the technologies they name, preference
  checks, the MAT-003 bands, and the evidence behind each number. A score is keyed by the job's
  fields, the preference version and the resume import, so any change re-scores. The queue
  orders by freshness × fit. Since NS-298 (slice 2) also in the app: the API's `GET` and
  `POST /settings/jobs` (session only, `apps/api/src/job-preferences.ts`): titles, seniority,
  places, remote kind, pay and deal-breakers, each field checked by `applyPreference` (the
  `jobs prefs set` check, exported by `packages/sources`; a refusal is `400 invalid:<fields>`),
  saved as a new version and every open job re-scored and recorded as the CLI does; the score
  thresholds stay with the CLI. The web app's "What jobs you want" (`/settings/jobs`,
  `src/job-settings.ts`), listed on `/settings`.
  Since NS-138 also the `job-match` route (`fit/model-match.ts`), off by default (real recordings
  since NS-266): for the requirements the rules left unmatched it proposes an atom and a verbatim
  quote, `checkJobMatches` keeps only those whose atom and quote check out, and `scorePending`
  takes them through an optional `assist` step (a score that used one is stored as
  `method: "rules_model"`; a failed assist keeps the rules score). No caller turns it on yet.
  Since NS-173 also posting liveness (SRC-010, `liveness.ts`): `checkPosting` re-checks a saved
  job's posting through its ATS's public API (Greenhouse, Lever, SmartRecruiters: 404 is closed;
  Ashby: absent from a board that answered, the board read once a pass); anything else is
  "unavailable". `checkPass` runs it on ready jobs whose source the ATS's API served, not tried in
  a day (closed ones weekly, so a wrong closure comes back), at most 50 a pass, behind each
  `source:<ats>` switch and breaker (only a 5xx, 429 or failed fetch counts against it), into
  append-only `posting_check` (`packages/db`, `liveness-write.ts`). A job closes only after two
  closed answers in a row (`job.closed`; `job.reopened` when it answers open again) and then
  leaves scoring; `jobs list` still shows it. EU Lever links aren't checked. Since NS-218 every
  `jobs check` pass then runs `withdrawClosedApplications` (`packages/db`): a closed job's
  application that hasn't gone out (`discovered` … `awaiting_approval`) moves to `withdrawn` with
  `reasonCode: "posting_closed"` (feed "Application withdrawn: the job's posting closed"), and
  the Apply Gateway refuses a closed posting (`PostingClosed`, via `isPostingClosed`) before it
  claims. Since NS-239 the same pass also closes each withdrawn application's open
  `application_package` Gate request through `withdrawApproval` by `system` (reason
  `posting_closed`; feed "An approval request was closed because the job's posting closed"),
  found from its own package rounds, so it leaves the Queue and `verifyApproval` refuses it; a
  request it couldn't close counts in the pass's `failed`.
  NS-426 migration 0181 keeps undated inventory out of fresh alerts and records dropped
  rows. Discovery caps watches at 500 and retires a discovered board after 30 complete
  polls with no match. HN threads younger than 48 hours allow ten draft reads per pass
  within the existing daily budget. Different IDs on one ATS block a content merge.
  Since NS-426 the check reads only each job's newest attempt and two newest answers
  (`readChecks` ranks them in SQL), stops re-checking a job closed over `CLOSED_RECHECK_DAYS` (30)
  ago, counted from its first closed answer, and a board's own listing closes jobs too: a complete
  read (`listBoardRead`: postings listed, nothing dropped or cut short of a cap or the board's own
  total, never a feed; HN has no `postingPrefix`) hands its links and ids to
  `recordBoardListing` (`packages/db`), which judges only the board's own jobs (every source under
  its `postingPrefix` and read from the ATS's list API, never one Paul added himself) and closes one on two missed reads at least `LISTING_CLOSED_GAP_MS` (6 h)
  apart (also checked inside the write's transaction), an `open` answer resetting a single miss,
  and only after the poll renews its lease. The poll also reads the stored jobs once a pass,
  with descriptions only for jobs first seen in the last `CONTENT_DEDUPE_DAYS` (90).
  Since NS-374 (#794 item 31, slice 2) the worker runs it too, hourly: `postingCheckWorkflow`
  (`apps/worker/src/workflows/posting-check.ts`, on `pipeline`, always started by `ensureLoops`)
  runs `checkPostings` (`src/activities/posting-check.ts`, ports `postingCheckPorts` in
  `wiring.ts`), the same `checkPass` binding as `jobs check` with the same due rule (`checkWindow`,
  now exported by `packages/sources`: not tried in a day, closed ones weekly, at most
  `CHECK_LIMIT` 50). It has no setting: each job site's `source:<ats>` switch and breaker hold its
  postings back. Its pass is the `posting_check` loop on Status, and a pass failing its 3 attempts is
  one `jobs.check` dead letter a pass. Since #794's audit a pass whose withdraw step failed or left some unmoved
  (`withdrawn` null or `withdrawFailed` above 0) is also one `jobs.check` letter a UTC day
  (`withdraw_failed`, 1 try), never failing the pass. Its own loop, never a step of the board poll. Don't run
  `jobs check` while the worker runs: two passes at once could take two quick closed answers for
  the two in a row a closure needs (the weekly re-check of closed jobs repairs one; no lease yet).
  Since NS-227 (slice 1) also a job's application form: `readGreenhouseForm`
  (`ats/greenhouse-form.ts`) reads a Greenhouse posting's `questions` (`?questions=true`, through
  `safeFetch`) into fields with their label, required flag, kind (`text`, `textarea`, `select`,
  `multi_select`, `file`, `hidden`), choices and question group; an unknown field type reads
  nothing. Stored in `packages/db` (`job-form-schema.ts`, `job-form-write.ts`: append-only
  `job_form`, a new row whenever the form differs from the job's newest, which is current; `saveJobForm`, `readJobForm`,
  `readJobAtsSources`) by `jobs form <job-id>`. Lever's and Ashby's public APIs publish no
  questions. `preparePackage` (`packages/pipeline`, slice 6) builds a package from it (no caller yet, #230).
  Databricks and MongoDB branded links map to a fixed board and job ID. The Gate checks
  the same identity against the stored sources. A required checkbox group accepts only the
  applicant's explicit choices for this application, wording and ordered option list. A
  changed list invalidates them. Never infer citizenship or export-control answers.
  The browser uses Greenhouse's official embed on these boards. Check the exact uploaded
  bytes and file reference, the phone country and chosen values before the one application
  POST. Require a successful response, the same job's confirmation URL, new visible receipt
  text and no remaining application form. Upload success alone proves nothing about submission.

  Since NS-163 also fresh-job alerts (`alerts.ts`, SRC-015, plain code): after every scoring
  pass, a job whose latest score is in the queue band and that is under an hour old gets one
  `job.fresh_alert` event, its feed line "Posted 12 min ago · Fit 88 · ready to approve". Inside
  quiet hours it is held (`job.fresh_alert_held`) and sent on the first pass after they end,
  unless it comes from a tier-1 watched board. Settings: `ALERT_QUIET_HOURS`, `ALERT_TIME_ZONE`,
  `ALERT_TIER1_IN_QUIET_HOURS` (`.env.example`). Events per job are stored once
  (`packages/db`, `alert-write.ts`). Since NS-199 (#172, slice 1) `readAlertCandidates` takes a
  `freshSince` (the caller passes now less `FRESH_MINUTES`) and reads only jobs that could still
  alert: those whose posting date, or first-seen time when undated, is after it, and those with a
  held alert not yet sent. Since NS-199 slice 2 Paul's own settings win over the `ALERT_*`
  defaults, field by field: append-only `alert_setting` (`packages/db`, `alert-setting-write.ts`:
  `setAlertSettings` merges one change into the newest version, a null field means the default,
  the same values store nothing, `alerts.settings_changed` carries field names only;
  `readAlertSettings`), merged by `effectiveAlertConfig` (`alerts.ts`, with the env parsers
  shared) and read on every alert pass, and `jobs alerts` (`alerts-cli.ts`). A stored zone this
  machine doesn't know falls back to the default. Since NS-199 slice 3 also Account → How Northstar works → Fresh-job alerts in
  the app: the API's `GET` and `POST /settings/alerts` (session only, `apps/api/src/alert-settings.ts`;
  a value is checked by `alertChange`, the same function as `jobs alerts set`, a null value resets
  it, and bad `ALERT_*` defaults fail only these routes with `503 alert_defaults_invalid`) and the
  web app's `/settings/search` (`src/search-settings.ts`, linked from `/settings`): each setting in words,
  "set here" or "default", with Save and "Use the default". Since NS-199 item 1 (slice 1) the push's
  storage and words exist, and since slice 2 the worker pushes each alert once (under Web push,
  below).

- Pasting a job link in the app (NS-323, SRC-001): the API's `POST /jobs/add` (session only,
  `apps/api/src/add-job.ts`, `{ url, text? }`). A sign-in site's link (`termsFor` prohibited) is
  never read; a known job site's link (`detectAts`) goes through `ingestUrl`; any other link is
  never fetched by the server. Without Paul's pasted description those answer `needs_text`, and
  with it they are saved from that text only (`ingestText`). After a save one scoring pass runs,
  and it answers the job's id, title and company (through `postingText`), fit score and band, and
  `prepares` (queue band and the job pipeline on, NS-319). A held-back model is `503 paused`; the
  ingest step's own reason never reaches the browser. The web app's "Add a job you found"
  (`app/jobs/add-job-form.tsx`, words in `src/add-job.ts`) is under "Add a job by link" on Jobs.
  It also appears in Activity's "Setup & automation" when the feed is empty. It asks for
  the description when told to and offers "Prepare an application" for a strong match while
  preparing is off.
  Since NS-338 (slice 1) a saved or already saved job is remembered as Paul's own: one
  `job.added_by_you` event per save cycle (`recordJobAddedByUser`, `packages/db`, `job-added-write.ts`;
  ids only, keyed per job, feed "You added a job"; a failed record never fails the save), and the
  answer says `draft: true` for a job saved without its title or company.
  Without a view, `GET /jobs` retains the separate bounded `added` response. With a view,
  read full save membership before ranking and paging. For you (`view=recent`) includes all
  saves and unremoved drafts. `saved` marks explicit saves, `state` enables inline controls
  and `alert` or `linkedin` marks LinkedIn origin. Keep a single row for each linked posting.
  An unreadable membership list returns `added: null`. Keep visible rows and offer a retry.
  "See it in Jobs" (`jobHref`) uses `focus` to select the saved job’s page and `jobAnchor`
  to outline its row. Drop the target on subsequent navigation.
  A draft's row has "Add its title and company" (`app/jobs/fill-draft-form.tsx`, `fillProblem`,
  `fillResultWords`): the API's `POST /jobs/fill` (session only, `apps/api/src/jobs.ts`; each value
  trimmed, 1–200 characters, none of the hidden characters `postingText` removes) fills a draft only
  through `fillDraftJob` (`packages/db`, `job-write.ts`: in one transaction under the job's row
  lock, company then title through `setJobField`, the `jobs set` write path, so a completed draft
  writes `job.draft_completed` once and a refused title leaves nothing written; `NotFound`,
  `NotDraft`), then runs one scoring pass (a failure never fails the fill).
- The job-data provider's client (NS-514, `packages/sources/src/jobdata/`; terms in
  `docs/job-data-apis-terms.md`): `requestJobData` calls only the career-site feeds
  (`active-ats`, `expired-ats`, `modified-ats`) with allowlisted query values; `active-jb` and any
  other path throw before any port runs. It is off unless `JOB_DATA=on` and a real
  `JOB_DATA_API_KEY` (`loadJobDataConfig`), then asks the `source:jobdata` switch, the daily and
  monthly caps (`countJobDataRequests`, counted from `source.job_data_requested` events; no
  migration), and the breaker, records the request, and sends it: the fixed https host, the key
  only in its header, no redirects, `JOB_DATA_TIMEOUT_MS`, `JOB_DATA_MAX_BYTES`. Postings are
  Zod-normalized (`parseJobs`): no `ai_*` or `org_*` field, only `source_type` "ats", https and not
  prohibited. No caller yet.
- The job-data provider's poll (NS-527): `providerQuery` (`jobdata/query.ts`) builds one
  `active-ats` request a pass from Paul's stored preferences: `time_frame=24h`, `limit=100`,
  plain text, his titles (and places, unless he wants remote work) as the provider's quoted
  `OR` phrases (at most 10 of 80 characters, cleaned to the allowlist's `PHRASES`, which now
  admits `title` and `location`); no title, no request. `providerPass` (`jobdata/pass.ts`) saves
  each posting through `storeProviderPosting` (dedupe against stored jobs and the batch, never
  discovery) with only the posting's own fields, and answers counts and codes.
- Qualifier headings in descriptions (NS-590): when a job has no structured requirements,
  `descriptionRequirements` (`fit/score.ts`) also reads "Minimum", "Basic", "Required" and
  "Preferred" qualification or requirement headings. Any line between a heading and its first
  bullet ends that section unread (fail closed), so a later Benefits, About or Responsibilities
  list is never read, and only another requirements heading opens a new section, so an earlier
  list never hides a later one; skipping an intro sentence is Paul's call in NS-591 (#1507). A "Preferred"
  list counts as nice to have, only beside must-haves the reader found, at most 20 bullets of each
  kind. `jobFingerprint` moved to `resume-evidence-v4`, so stored scores are refreshed.
- Postings Northstar can't check (NS-592): `readCheckSources` (`packages/db` `liveness-write.ts`)
  gives each job the source the liveness pass would check, by the same predicate as
  `readJobsToCheck`, and `postingUncheckable` (`liveness.ts`) says when that source's link can't be
  re-checked (`checkPass` skips by it). A ready, open job with no such source, or an uncheckable
  one, is `openUnverified` on Jobs and its page (`listJobs`' and `readJobDetail`'s `checkSource`).
  Plain code over stored fields: no request, and never a new host to make a posting checkable
  (ADR-0003).
- A linear-time requirement bullet pattern (NS-593): `REQUIREMENT_BULLET` (`fit/score.ts`) is
  `/^[-*•]\s+(\S.*)$/`. The old `(.+)` tried every split of a bullet's spaces on a line holding a
  stray `\r`, U+2028 or U+2029 (about 4 s at 100,000 characters); the new one reads exactly the same
  words (a fixed-seed test holds the two equal) in linear time.
