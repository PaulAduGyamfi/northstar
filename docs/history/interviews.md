# History: Interviews, prep and briefs

Moved word for word from AGENTS.md by NS-471. This is what each ticket built, in the
order it was written. The rules agents follow are in AGENTS.md; where this file and
AGENTS.md disagree, AGENTS.md and the code win.

- Interview detection (NS-169, CAL-002), slice 1, plain code in `packages/inbox`
  (`src/interview/detect.ts`):
  - `detectInterview` turns one calendar event into an interview for one application. The title
    must name one, and an organizer or attendee domain must be under exactly one open
    application's own company domains inside its active window. Shared ATS and freemail domains
    never pick (`SHARED_DOMAINS`, shared with `matchMail`).
  - The format comes from fixed words. The interviewers are the company's attendees.
  - Every detection is `confirmed: false`: invites aren't authenticated, so it is Paul's to
    confirm and never moves a status.
  - `interviewFromMail` marks an interview to schedule from a linked `interview_request` or
    `scheduling` message.

  Only bare `local@domain` addresses count (`bareAddress`).

  ADR-0026 (Accepted) decides `calendar.events.readonly`, on its own consent, under ADR-0014's
  token model, with fields limited to what detection reads. Writes come later through the Gate.
  Since NS-240 (slice 1) also the read-only client (`src/calendar/`):
  - Since NS-359 also `listBusy`, the same read for prep's busy time (span `calendar.busy`): a
    timed event's start and end, or an all-day event's two dates, cancelled ones left out.
  - `createCalendarClient(...).listEvents({ timeMin, timeMax })` reads only the primary calendar's
    `events.list`, in a window of at most 60 days, with `fields=` limited (`EVENT_FIELDS`), so
    descriptions, locations and conference links are never fetched.
  - It maps each timed event to `detectInterview`'s `CalendarEvent`, skipping all-day and
    incomplete items.
  - Every read goes through the `calendar` breaker, with the Gmail client's retry rules.
  - Its token is its own type, `CalendarAccess`, which never stands in for a Gmail token (a type
    test). A boundary scan of `src/calendar/` refuses writes, other endpoints and calendars, and
    the excluded fields.

  ADR-0026 is accepted. Since NS-240 slice 3 also its consent flow, `authorizeCalendar`
  (`oauth.ts`): the same desktop PKCE flow as `authorizeGmail` (one private shared flow), asking
  for `calendar.events.readonly` only, with no refresh token. A grant of anything but exactly that
  scope (a Gmail scope, a wider Calendar scope, several) is refused, and it returns a
  `CalendarAccess`. Its caller is `funnel interviews` (slice 6).
  Since NS-240 slice 2 also storage and Paul's decision, in `packages/db` (`interview-schema.ts`,
  `interview-write.ts`, append-only):
  - `recordInterviewDetection` stores a detection once in `interview_detection`, with an
    `interview.detected` event on the application ("Found a possible technical interview on your
    calendar: confirm it"). It holds the event id, format (`INTERVIEW_FORMATS` in
    `packages/domain`), start, end and interviewer count, never a title, address or name. A change
    is a new version and the highest version per event and application is current. Invites aren't
    authenticated, so an event keeps at most 10 versions and 50 detections are stored a day; a
    dismissed event stores nothing more, and moves are `interview.rescheduled`.
  - `decideInterview` records Paul's one `confirmed` or `dismissed` per detection
    (`interview_decision`, `interview.confirmed` / `interview.dismissed` by `user`) and refuses a
    different second decision or one on a replaced version. Neither moves a status.
  - `listInterviews` gives the current detections with their decisions.

  Since NS-240 slice 4 also the run, `runInterviewDetection` (`packages/inbox`,
  `src/interview/run.ts`, plain code with ports): it reads one window (now to now + 30 days,
  `DETECTION_WINDOW_DAYS`) through `listEvents`, runs `detectInterview` against the open
  applications and stores each interview through its `record` port (ids, format, times and the
  interviewer count; the addresses stay in memory). A `TooManyChanges` refusal becomes one dead
  letter per event and application, and `DailyLimit` one per day that also stops the run's
  storing; a refused invalid detection or unknown application gets one too (kind
  `calendar.interview_detection`; keys hold a SHA-256 prefix of the event id). It
  returns counts on a `calendar.detect` span; a failed read, store or letter stops it
  (`stoppedBy`). It matches only companies whose mail domains Paul entered (`jobs domains`,
  NS-252); its caller, `funnel interviews` (slice 6), passes them in from `readLinkCandidates`.

  Since slice 5 also Paul's confirm step in the app: the API's `GET /interviews` (each current
  detection's format, times, interviewer count, decision and the job's own title and company from
  `readFeedNames`; never the calendar event id, an invite's title, an address or a name) and
  `POST /interviews/decide` (one `confirmed` or `dismissed` per detection through
  `decideInterview`; `not_found`, `superseded`, `already_decided`), session only
  (`apps/api/src/interviews.ts`), and the web app's `/interviews` (`src/interviews.ts`, in the
  nav's "More" menu): waiting detections marked "Not verified" with Confirm and Dismiss, then decided
  ones. Neither choice moves a status.
  Since slice 6 the run's caller is a command Paul runs, `funnel interviews` (`packages/funnel`,
  `interviews.ts`; the one package that already depends on both `inbox` and `db`): consent on that
  run (`authorizeCalendar`, the token in memory only), `runInterviewDetection` over the next 30
  days with the stored `calendar` breaker, candidates from `readLinkCandidates`
  (`toInterviewCandidates`: active from creation, Paul's company domains only), `recordInterviewDetection`
  and `recordDeadLetter`; it prints counts only. Scheduled detection in the worker needs a stored
  refresh token (ADR-0026), which is Paul's decision.

- Interview prep (NS-170, CAL-003/004), slice 1, plain code in `packages/domain`
  (`interview-prep.ts`): `planPrepBlocks` proposes CAL-003's default prep for one interview, two
  45-minute blocks in the 3 days before (one per day where it can, nearest days first, earliest
  free quarter hour inside working hours in Paul's time zone, ending at least an hour before) and a
  15-minute warm-up an hour before. It only uses free time after now, never shortens a block, and
  reports what it couldn't place (`missingPrep`, `warmUpMissing`). `reminderTimes` gives the
  day-before and hour-before reminders, dropping any already past.
  Since NS-241 (slice 1) proposals are stored: `proposeInterviewPrep` (`packages/db`,
  `interview-prep-write.ts`) checks that the detection is the candidate's, current and confirmed
  by Paul, runs `planPrepBlocks` over the stored interview's times with the caller's busy time,
  working hours, time zone and clock, and stores one append-only `interview_prep_proposal` per
  detection with its `interview_prep_block` rows (`prep` or `warm_up`, times only) and one
  `interview.prep_proposed` event (ids and counts; a fixed-word feed line). A second call stores
  nothing and answers the first proposal. `readPrepProposal` reads it back. No caller, approval
  card or briefs yet.
  ADR-0031 (Paul accepted it) decides the writes: approved blocks go to a Northstar calendar
  Northstar creates, with `calendar.app.created`, one `prep_plan` approval per interview, inserts
  only. Since NS-241 slice 3 the Calendar Gateway's writer module exists in `packages/gateways`
  (`src/calendar/`): `CalendarWriteAccess` and its own consent flow `authorizeCalendarWrite`
  (exactly `calendar.app.created`, PKCE, the token in memory for one run, a wider grant refused),
  and `requests.ts` with the only three calls (create the calendar with a fixed marker, find it by
  that marker, `events.insert` with `sendUpdates=none` and a body of exactly the event id, a fixed
  title and UTC start and end; 409 means already written), behind the `calendar_writes` kill
  switch and the `calendar` breaker, with a runtime allowlist and a boundary test.
  Since slice 4 (migration 0104) plans go through the Gate and the writer:
  - `requestPrepPlanApproval` (`packages/db`, `prep-plan-write.ts`) files one `prep_plan` request
    per stored proposal of a current, confirmed interview, never from caller-built blocks, with
    `prep_plan_request` in the same transaction (append-only; a foreign key pins the request's id,
    kind and hash).
  - The hash is `prepPlanContentSha256` (`packages/domain`, `prep-plan.ts`): the proposal, the
    detection id and version, the calendar's name and each block's kind, times and fixed title.
  - `writePrepPlan` (`packages/gateways`, `src/calendar/gateway.ts`) re-hashes the stored plan and
    calls `verifyApproval`. On a reschedule (a new detection version) it withdraws the approval by
    `gateway` and writes nothing. Without the scope it answers `scope_missing`.
  - It then claims the decision (`claimPrepWrite`, `prep-ledger-write.ts`: one write at a time
    per candidate, a 5-minute lease) and uses the stored Northstar calendar, else the marked one,
    else a new one (`northstar_calendar`, saved as soon as Google names it).
  - It inserts each block with `prepEventId` (the decision's hex and the index, so a retry answers
    409) and records the write once (`prep_write_record`, `calendar.prep_written`: ids and the count,
    "Added 3 prep blocks to your Northstar calendar").
  - `calendar.prep_write` is a dead-letter kind for its caller.

  Since slice 5 the caller is a command Paul runs, `funnel prep` (`packages/funnel`, `prep.ts`;
  `@northstar/funnel` depends on `@northstar/gateways` for it). In one run it:
  - proposes prep for each confirmed, upcoming interview with no proposal. It uses Paul's zone
    and working hours (`loadPrepConfig`: `PREP_TIME_ZONE`, else `ALERT_TIME_ZONE`, and
    `PREP_WORKING_HOURS`, default 09:00-17:00; since NS-359 also `PREP_BUFFER_MINUTES`, 0–120,
    default 15: minutes kept clear between a prep block and busy time on both sides, passed to
    `planPrepBlocks` as `bufferMinutes`, whose own default is none). Since slice 6 the planner's busy time is what is
    stored (`busyFor`, at most 500, soonest first): every other interview not dismissed or over,
    and every stored proposal's blocks, including ones planned earlier in the run. Since slice 7
    `funnel prep --busy-from-calendar` (opt-in) adds Paul's own calendar: only when an interview
    is about to be planned, it asks `authorizeCalendar` (read-only, its own consent, the token in
    that call for the run, #400) and reads the primary calendar once from now to the latest such
    interview's start (at most 60 days) through the `calendar` breaker, keeping each event's start
    and end only (cancelled ones dropped). Each plan gets only the events in its own prep days
    (`calendarNear`: `PREP_DAYS` plus a day before the interview), so a long calendar can't push
    them out of the 500. Since NS-359 it reads through `listBusy` (`packages/inbox`; `EVENT_FIELDS`
    now also asks for an all-day event's `date`, still never a description or location;
    `listEvents`, detection's read, still skips all-day events), and an all-day event (a day off)
    is busy from local midnight to midnight in Paul's zone (`calendarBusyIntervals`, through
    `allDayBusy` in `packages/domain`). An interview more than about 60 days out gets none. A refused consent or failed read plans with stored busy time and prints
    why by the error's class (`calendarLine`);
  - files each proposal with `requestPrepPlanApproval`. A replay counts as already sent;
  - writes the approved plans. Only then does it ask consent (`authorizeCalendarWrite`, in memory
    for that run, #400). The plans come from `readApprovedPrepPlans` (`packages/db`,
    `prep-plan-read.ts`: past the undo window, not undone, withdrawn or written; ids only, at
    most 50). Each goes through `writePrepPlan` behind the stored switch and breaker;
  - prints counts, plus each newly filed plan's interview and block times in his zone (his terminal
    only).

  Since slice 6 the Queue shows a plan too: the API's `GET /approvals/prep-plan` (session only,
  `apps/api/src/prep-plan-view.ts`) answers `readPrepPlanView` (`packages/db`,
  `prep-plan-read.ts`, read-only): the interview the plan was filed for, each block's kind and
  times in order, and `rescheduled` when a newer version of the interview is stored. It never
  answers the event id, calendar id or hash. "Show the plan"
  (`app/approvals/prep-plan-preview.tsx`) words it in the browser's own zone (`prepPlanLines`,
  `src/prep-plan.ts`), with a line telling Paul to reject a rescheduled plan; since its follow-up
  the Queue renders it on every `prep_plan` item (`hasPlanPreview`).
  Since NS-412 (migration 0156) the plan says why: `planPrepBlocks` gives each prep block a reason
  code (`PREP_BLOCK_REASONS`: the start of working hours, after something on the calendar with its
  gap, after another prep block, after now, the first free time) and why prep or the warm-up
  couldn't be placed (`PREP_MISSING_REASONS`, `WARM_UP_MISSING_REASONS`), stored by
  `proposeInterviewPrep` (`interview_prep_block.reason`, `interview_prep_proposal.missing_reason`
  and `warm_up_missing_reason`; CHECKs keep them to those codes, a block reason on prep blocks
  only; null on proposals stored before it). `readPrepPlanView` reads them beside the plan, never
  through it, so `prepPlanContentSha256` is unchanged; the API passes the codes on and "Show the
  plan" words them (`REASON_WORDS`, `src/prep-plan.ts`). Codes only reach the span, never a time.

  A write that throws becomes a `calendar.prep_write` dead letter (`write_failed`,
  `claims_exhausted`), and so does a refusal no later run clears (`plan_not_found`,
  `plan_changed`, `approval_not_valid`, `rescheduled` when the Gate wouldn't close the old
  approval); either is passed over until Paul retries it. Google not answering stops the writing
  with no letter.

- Company snapshots and interview briefs (NS-283, #461, CAL-005), slice 1, plain code in
  `packages/domain` with no I/O, model, storage or caller yet:
  - `buildCompanySnapshot` (`company-snapshot.ts`, the Research Service's snapshot) reads only
    what its caller hands it from storage: the company's name and its saved jobs. It gives up to 2
    "about" sentences quoted verbatim from postings that name the company, the open jobs' titles
    (freshest first, at most 10) and the stack: technologies from the fixed `STACK_TERMS` list the
    postings name as whole words (everyday words such as Go, Rust or React only with their
    capital), most named first, at most 15. Posting text is untrusted: it is only ever quoted with
    its job, and a sentence with hidden characters (controls, `\p{Cf}`, blank-looking ones, the
    grapheme joiner, variation selectors, unusual spaces, 3+ combining marks in a row) or over 300
    characters is skipped. `checkSnapshot` holds any snapshot to the builder's rules: it refuses a
    line that cites nothing, cites an unknown job or says what the cited job doesn't, an about line
    that doesn't name the company, a role whose job is closed, and a section past its maximum.
  - `buildInterviewBrief` (`interview-brief.ts`, the Prep Coach's brief) puts together the job's
    title, the snapshot, the must-haves the caller matched (`matchRequirements`) with the proof it
    picked (`selectEvidence`'s atom and story ids) and the unmatched must-haves as gaps.
    `checkInterviewBrief` refuses an uncited line, an unknown job, atom or story, a role, match or
    gap line citing another job than the interview's, a match line with no proof or not among the
    job's requirements, and a gap line citing an atom or story.

  Since its site slice also the company's own home page: `readCompanySite` (`packages/sources`,
  `research/site.ts`) reads `https://<domain>/` for a domain Paul entered (`jobs domains`), checked
  again with `normalizeDomain` and `isSharedDomain`.
  - Its terms are declared first (`companySiteTerms`: prohibited sites and ATS hosts refused).
  - `robots.txt` is asked first: a site-wide `Disallow: /` for `*`, a 5xx or a 429 stops it. A
    robots.txt that redirected to another host counts as no rules.
  - Both reads go through `safeFetch`. The page must end on that domain or its `www.` name (whose
    own robots.txt is asked too), answer 200 and be HTML.
  - `htmlText` turns it into visible text in one linear pass: scripts, styles, templates and the
    page title dropped whole, a tag's end found outside quoted attributes, only `svg` closing
    itself, at most 50,000 characters.
  - Every failure is a `SiteRefusal`, never a throw; its `research.site_read` span holds the
    domain and the outcome only.
  - A snapshot's about lines may cite the page (`source: "site"`, its URL), checked against the
    page's text; nothing else may. No caller yet.

  Since slice 2 snapshots are stored (`packages/db`, `company-snapshot-write.ts`, migrations
  0116–0117): append-only `company_snapshot`, one version per change per company (the newest
  current), holding the about, roles and stack lines with their `job` or `site` cites, and, when
  the site was read, its page URL and the SHA-256 of its text (never the text).
  `readSnapshotJobs` gives a company's ready jobs as `SnapshotJob`s (freshest first, at most 200,
  closed by posting liveness). `saveCompanySnapshot` reads them itself under the company's row
  lock, refuses another company's name, a site page off the company's domains Paul entered (or
  their `www.` name) and any `checkSnapshot` problem, and stores nothing when the lines and site
  URL equal the newest version's; `company.snapshot_saved` carries ids, the version and counts
  (feed "Updated a company snapshot"). `readCompanySnapshot` gives the newest. No caller yet.
  Since slice 3a the brief has an API: `GET /interviews/brief?detectionId=` (session only,
  read-only, `apps/api/src/interview-brief.ts`), only for a current detection Paul confirmed
  (`not_confirmed`, `not_found`; `no_job` when its job is no longer ready). It reads the application's job and company (`readBriefTarget`,
  `packages/db`), the company's ready jobs, the current resume import's atoms and his approved
  stories, builds the snapshot in memory from stored jobs (no site read, nothing saved), matches the
  job's requirements with `matchRequirements` (now exported by `packages/sources`; a requirement
  `quotable` refuses is left out and counted as `leftOut`), takes the matched atom plus up to 2
  stories `selectEvidence` finds by their parts (never their title) as proof, and answers only a brief
  `checkInterviewBrief` accepts (else `503 brief_unchecked`). Each line's sources are words (a
  posting's title, a resume line, a story's title), never an id; labels go through `postingText`,
  and line text is shown whole since the check held it to `quotable`. Since #794's click-through
  the brief also says `hasResume`; with none imported the page says to add one and links to
  "Your resume". Since slice 3b the web
  app's `/interviews` has "Show the brief" on each confirmed interview (`app/interviews/brief-preview.tsx`,
  words in `src/interview-brief.ts`), fetched only when Paul asks. Since slice 3c an open brief has
  "Read the company's website": only when Paul presses it, the API's `POST /interviews/brief/refresh`
  (session only, one at a time, `409 busy`) reads the company's own home page through
  `readCompanySite` (its rules unchanged) from the domains he entered (`jobs domains` or Account → How Northstar works → "Company web addresses"; none is
  `409 no_domain`), at most `SITE_TRIES` (2) in order, stopping at the first that reads. The page
  goes to `saveCompanySnapshot` unchanged (a refusal is `503 snapshot_refused`), and the answer is
  the brief built and checked with it (`site: "read"`). A site that can't be read answers the
  postings-only brief with its reason (`siteWords`). Nothing reads a site in the background.
  Since NS-369 (#781) Paul saves those addresses in
  the app too: Account → How Northstar works → "Company web addresses" (`/settings/domains`,
  `app/settings/domains/`, words in `src/company-domains.ts`). It is the API's
  `GET`/`POST /settings/domains` (session only, `apps/api/src/company-domains.ts`) through
  `readCompanyDomains` and `setCompanyDomain`, with their own checks. A refusal is a fixed code
  (`invalid_domain`, `shared_domain`, `not_found`, `held_by_other`), never the address. The
  brief's `no_domain` answer links there (`refreshLink`).
  Since slice 5 the summary's route exists, off by default and with no caller yet:
  `interview-brief-summary` (`packages/sources`, `research/brief-summary.ts`, prompt v1). It takes
  the company's stored name and a checked brief's lines, numbered, all in one `untrustedBlock`
  (posting and site text), and answers at most 4 sentences, each citing the lines it rests on.
  `summarizeBrief` (on only with `enabled: true`; no lines, no call) keeps a sentence only when
  `summaryProblems` (plain code) finds nothing: it cites lines that exist, is `quotable` with no
  link, email address or line break, every number (digits or a number word) is in a cited line,
  and every name (a capitalised word other than an ordinary sentence opener) is in a cited line,
  spelled the same way, or is the company's own name. It proves "backed by the cited lines", not
  "true": a judgment with no name or number isn't caught, which the prompt forbids and the
  eval's `forbidden` words check. Behind `agent:interview-brief-summary`, the `anthropic` breaker
  and the spend cap (priority `normal`). Its eval set (`evals/interview-brief-summary/`, 4
  synthetic cases, one with an instruction planted in a posting line) has hand-written fixtures
  and a provisional 4/4 baseline until Paul records real ones (ADR-0016 item 8).
  Since slice 6 it has a caller, off unless `INTERVIEW_BRIEF_SUMMARY=on` in the apps' settings
  file (`loadBriefSummary`, `apps/api/src/config.ts`; any other value stops the API by name; a
  settings-file value, since an app feature setting needs a migration): the API's
  `POST /interviews/brief/summary` (session only, served only while on and a real Claude key is
  set, one at a time, `409 busy`) builds the same checked brief as the GET (stored postings only,
  never a website read) and calls `summarizeBrief` through the API's gateway, answering the kept
  sentences each with the text of the lines it cites (the lines the model saw, never numbers the
  page would match to its own brief), the dropped count, or why there is none; held back is
  `503 paused`. Nothing is stored. `GET /interviews/brief` answers
  `canSummarize`, and an open brief on `/interviews` has "Summarize it", only on Paul's press,
  showing each sentence with the brief lines it cites word for word ("From the brief: …",
  `summaryView`, `src/interview-brief.ts`); a sentence with no cited line isn't shown.
