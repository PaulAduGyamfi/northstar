# History: Resilience, health and the feed

Moved word for word from AGENTS.md by NS-471: what each ticket built, grouped by area.
 Every rule written here still applies; AGENTS.md summarises the main ones.
Where the two disagree, AGENTS.md and the code win.

- Resilience (NS-126, ADR-0007): the circuit breaker state machine in `packages/domain`
  (`breaker.ts`: 5 failures open it, 60 s pause doubling to 15 min, one probe), stored per
  dependency in `packages/db` (`dependency_breaker`, `breaker-write.ts`: `acquireCall`,
  `recordCallOutcome`, `readBreakers`), and append-only kill switches per subsystem
  (`kill_switch`, `kill-switch-write.ts`: `setKillSwitch`, `isSubsystemOn`, `readKillSwitches`).
  Since NS-147 board polling uses both: each board is read only while `source:<ats>` is switched
  on and its breaker allows the call (`packages/sources`, `poll-guard.ts`).
  Since NS-174 the LLM gateway and the Gmail client take an optional `CallGuard`
  (`packages/llm`, `guard.ts`):
  - A route runs only while `agent:<route>` is on and the `anthropic` breaker allows it.
  - Each Gmail read goes through the `gmail` breaker.
  - A held-back call throws a retryable `HeldBack` and never goes out.
  - Only the dependency's own failures count: a retryable transport error, or no answer, 429,
    5xx or a rate limit from Gmail. A 400 or 404 means it answered.

  The funnel, sources and profile CLIs and the API wire it to the stored switches and breakers.
  Since NS-206 the API answers a held-back capture with 503 naming the switch or breaker, and the
  Apply Gateway checks `auto_apply`, `adapter:<ats>` and the `ats:<ats>` breaker before it claims
  (held back: the `HeldBack` refusal, nothing claimed). Only a step timeout counts against the
  ATS's breaker.
  Since NS-176 every external call has a time limit (RES-005): `safeFetch`'s host lookup (5 s,
  `DNS_TIMEOUT_MS`), the Anthropic client's default (180 s, down from the SDK's 10 min; each route
  still passes its own), Postgres in `connectDb` (10 s connect, 60 s per statement; migrations use
  their own pool), the extension's capture request (5 min) and the web app's browser calls through
  `apiFetch` (15 s). Since NS-176 slice 2 also an LLM spend cap (RES-009, ADR-0021, Accepted):
  each route has a priority (`fresh`: `job-extract`, `job-match`, `verification-extract`; `low`:
  `mail-classify`; else `normal`), and with `LLM_DAILY_CAP_USD` / `LLM_MONTHLY_CAP_USD` set
  (`loadLlmBudget`) the gateway holds a call back (`HeldBack` by `budget`, before the switch and
  breaker) once today's or this month's spend reaches 80 % of a cap for low, 100 % for normal or
  125 % for fresh. Each reply's cost goes to append-only `llm_spend` (`packages/db`,
  `spend-write.ts`: `recordLlmSpend`, `readLlmSpend`, `dbSpendMeter`); the CLIs and the API wire
  it. Since NS-219 `/health` shows it too: the API's `GET /system/spend` (session only,
  `apps/api/src/spend.ts`) gives today's and this month's spend, the caps and the priorities
  held back now (`pausedPriorities`, the gateway's own rule), and the "AI help costs" card (named so since NS-292) says it in
  words (`src/spend.ts`). Since NS-362 (slice 2, ADR-0044, Accepted) a route may also have its own daily cap
  (`LLM_ROUTE_DAILY_CAPS_USD`, `route=dollars` pairs, read by `loadLlmBudget` into
  `routeDailyUsd`): `spendHold` checks the global caps by priority, then the route's own cap at
  100 % whatever its priority (`HeldBack` by `budget`, `route_daily`), on its spend today
  (`readRouteSpendToday`, the meter's `routeSpentToday`; a meter without it holds a capped route
  back). The embedding client uses the same rule. `GET /system/spend` also answers each route's
  calls and spend today and this month (`readLlmSpendByRoute`, dearest first), its own cap and
  whether that cap holds it now, and the card lists them under "What each kind of help cost" in
  the route's words (`ROUTES`). Each worker pool also has a limit (`apps/worker/src/pools.ts`:
  `loadPoolLimits` reads `WORKER_PIPELINE_CONCURRENCY`, default 4, at most 16, and
  `WORKER_APPLY_BROWSER_CONCURRENCY`, default 1, at most 4; `workerOptions` gives a pool's
  Temporal options: the limit on activities, at least 2 workflow tasks), for the worker process
  (#230) to use.
  Since NS-175 also the dead-letter store (RES-007, `dead-letter-write.ts` in `packages/db`,
  append-only): `recordDeadLetter` keeps work that exhausted its retries (kind, subject id, reason
  code, attempts; one per idempotency key), `listOpenDeadLetters` shows what waits, and
  `resolveDeadLetter` records Paul's retry, skip or hand-off once. Its first producer is the
  stale-claim sweep (NS-220, `apply.stale_sweep`). Since NS-215 also the view: the API's
  `GET /dead-letters` (never the subject) and `POST /dead-letters/resolve` (session only, always
  as Paul, `apps/api/src/dead-letters.ts`). Activity (`/`) and Status (`/health`) share the
  "Needs your attention" list (formerly "Stuck work", NS-292) in `app/health/stuck-work.tsx`.
  Hide it on a successful empty read and explain a failed read. Each row shows the task, reason,
  time and available next step (`src/dead-letters.ts`). When an application is known, include
  its company mark, title and link. Keep the legend and accessible, item-specific names for
  Try again, Stop trying and I'll do it myself (Retry, Skip and Hand off before NS-328).
  Explain the result of each choice. Since NS-236
  `recordDeadLetter` takes only a kind on `DEAD_LETTER_KINDS` (`apply.stale_sweep`,
  `apply.submission`, `calendar.interview_detection`, since NS-213 slice 2
  `apply.signal_relay`, since NS-241 slice 4 `calendar.prep_write`, since NS-193 slice 3
  `push.notify`, since NS-281 `mail.draft_write`, `mail.nudge` and `pipeline.answer_draft`, and
  since NS-280 `pipeline.job` and `pipeline.start`, since NS-294 `jobs.poll`, since NS-355
  `calendar.prep_plan`, since NS-346 `apply.browser_close`, since NS-390 `pipeline.cover_letter`, and since NS-374 `jobs.check`); a
  new producer adds its own.

- Health and feed (NS-125, RES-013, OBS-002): `systemHealth` (`packages/domain`, `health.ts`)
  turns breakers, kill switches and board watches into `healthy / degraded / down` per subsystem
  with a plain reason, and `feedLine` (`feed.ts`) turns an event into one plain sentence from
  checked payload fields only. `packages/db` reads them with `readSystemHealth` and `readFeed`
  (newest first, paged by position) and `readFeedAfter` (what's new after a position).
  Since NS-379 `systemHealth` also takes `scoring` (`{ resume, preferences }`, read by
  `readSystemHealth` with one-row queries by `readScoringProfile`'s and `readPreferences`' rules)
  and adds a degraded `setup` part for each missing input (`scoring:resume`,
  `scoring:preferences`): without either, scoring does nothing and new jobs wait unscored. Status
  words each with a link to "Your resume" or "What jobs you want" (`apps/web/src/health.ts`);
  with both stored there is no part.
  Since NS-153 they're in the app: the API's `GET /system/health`, `GET /feed` and
  `POST /system/kill-switches` (session only; a flip is Paul's, ADR-0002), the web app's
  `/health` page (titled **Status** since NS-292, under More) with kill-switch toggles under
  "Pause or resume", the nav's health dot, and "Activity history" on Activity. `LiveFeed`
  (`app/live-feed.tsx`) polls every 3 seconds while the tab is visible. Since NS-189 each
  `GET /feed` item also carries `jobTitle` and `company` (or `null`), read per page by
  `readFeedNames` from Paul's own job rows for
  `job:<id>` and `application:<id>` aggregates; never stored in events or put in the line text.
  The web feed shows them after the line as plain text (`feedSubject`).
  Since NS-328 (slice 2) the feed on Activity and an application's "What happened" read as cards by
  day (`feedDays`, `src/feed-cards.ts`): Today, Yesterday, a weekday, then a date; neighbors of
  the same kind on one day fold into one card with a plain sum ("Northstar saved 3 new jobs") and
  "Show all"; times in words (`whenWords`: "2 hours ago", "at 3:05 PM"), never a timestamp list.
  Since NS-318 slice 2a (live progress) Activity's feed reads by application: `readFeedNames` also
  names submission and approval lines through their application and gives each named line its
  job's id, `GET /feed` sends it as `jobKey` (a SHA-256 prefix, never the id), and the web feed
  gathers a day's lines about one job into one card headed by where it stands ("Northstar applied
  to Backend Engineer at Globex", `jobCardTitle`, `src/feed-progress.ts`), its steps behind a tap,
  with Paul's settings folded into one card a day; approval decisions, undelivered pushes, safety
  switches and stuck items always stand alone (`STANDS_ALONE`).
  Since slice 2b-1 each application also has a step: `readApplicationProgress` (`packages/db`,
  `progress-read.ts`, read-only: a tailored resume stored for its job since the application began, and the package step's
  newest stop with no status move since) and `progressOf` (`apps/api/src/progress.ts`: found,
  matched, not started while the job pipeline is off, not running (since NS-431: the pipeline is
  on but its pool's heartbeat is stale, by `readSetupFacts`' rule, so never a fake "tailoring";
  an unreadable heartbeat gives no step), tailoring, filling, needs you with the
  stop's known reason codes, your hands for a job-site check, waiting, sending, sent, interviewing, offer, closed), sent as
  `progress` on `GET /applications` and the timeline's application (null when a read failed).
  Since NS-327 (slice 1) also what was actually sent: `readSentApplication` (`packages/db`,
  `sent-read.ts`, read-only) gives an application's submission that finished `submitted` with its
  proof (the site, when, Paul's or a rule's approval, the approved request, the confirmation page,
  what was typed by field name, and whether the resume sent is the approved package's), null when
  Northstar didn't send it. The API's `GET /applications/sent?id=` (session only,
  `apps/api/src/sent.ts`) answers it field by field: the confirmation page's visible words only
  (`htmlText`, then `postingText`), the package's answers with what was typed (never the contact
  details, files, apply URL, HTML or screenshot) and the request id for the resume preview.
  Since slice 2 an application's page shows it as "What was sent" (`app/pipeline/[id]/what-was-sent.tsx`,
  words in `src/sent.ts`): when and where, whose OK, the job site's last page and the answers as
  text, a warning when another resume went out, and "Open the resume" (the Queue's preview); a sent
  status with no copy says Northstar has none (never who sent it: a handoff Northstar filled may
  have gone out from Northstar too). When no receipt is available, the full application page
  offers the job's current resume separately, using the timeline's job ID only on request.
  Since slice 2b-2 the web app words progress in `apps/web/src/progress.ts`. An Applications
  board card shows its step where it says more than the status (`cardStep`). The application
  page shows a sentence (`progressLine`) and marks its step in the journey (`journeySteps`).
  NS-366 replaced the former "Working on now" card with the Live view in Applications and
  removed the old dashboard and its tests (Paul, 2026-12-09: "Don't leave stale code remove it").
  Applications and Activity share `applicationsPoller` (`src/working-now-poll.ts`). Each reads
  its own application list every five seconds, skipping hidden tabs and overlapping requests.
  Since NS-339 (#660) the API's `NEEDS_CODES` also passes on the general form filler's stops
  (`unmapped_required`, `invalid_package`, `no_apply_page`, `browser_off`, `page_challenge`,
  `not_a_form`), each with a sentence on the application page (`STOP_SENTENCES`,
  `apps/web/src/progress.ts`); `browser_off` links to Account →
  "How much Northstar does", and a stop with no reason the page
  can name links there too (`fallbackLink`).
  Since the robustness pass's wording sweep (#794, 2026-12-10, `specs/NS-374/wording-sweep.md`)
  each cause is named on its own:
  - **No browser.** `no_browser` (no browser the general filler may use on this machine, linking
    to Status) is split from `browser_off` (sending off or paused) by `offCode`. A `not_started`
    submission letter reads `not_started_no_browser` while sending was on; it is redriven like
    `not_started_sending_off`.
  - **Status conflict.** A `status_conflict` stop is one `needs_human_status_conflict` letter
    (behind `patched("ns-374-status-conflict-letter")`).
  - **Greenhouse close.** The Greenhouse driver's browser closes within `BROWSER_CLOSE_MS`, as the
    general filler's does. One left running is a `left_running_open` letter: it has no proxy, so
    it isn't cut off.
  - **The sweep's warning.** A handoff says "may have gone out" only when its submission has a
    press row (`listOpenHandoffs`' `pressed`), and so does "What the browser saw"
    (`readDiagnostic`'s `pressed`, `GET /applications/diagnostic`, `leadLine`).
  - **Refused Google client.** Google refusing the reads client is `client_refused`: one letter a
    day, and the grant is not marked broken.
  - **Discovery.** A pass with no job titles reads off on Status, and one whose index didn't
    answer reads failed.
  Since NS-337 (slice 1) it moves: `ProgressBar` (`app/progress-bar.tsx`) shows how far along the
  journey an application is (`progressPercent`: the reached step's place, 0 to 100, never moving
  inside a step) as a bar with an accessible value and the same in words ("About 50% of the way"),
  and, only while Northstar itself is moving it (`isWorking`: tailoring, filling, sending), a small
  spinner, "Working…", a sheen on the bar and the journey's current step pulsing. The bar
  appears on working Applications board cards and the application's detail page. While working,
  the detail page refreshes every five seconds (`RefreshWhileWorking`), skipping pending requests.
  Active views and the drawer keep checking past 30 minutes. They pause when hidden and
  check once on return. Keep this animation in
  NS-340's `prefers-reduced-motion: no-preference` block so the words remain still with reduced
  motion. Since slice 2 it also says how much longer: `usualStepMinutes` (`packages/domain`,
  `step-timing.ts`) takes the median of the newest 20 "prepare" runs (into `queued` to into
  `awaiting_approval`) and "send" runs (into `submitting` to the next move), at least 3 (runs over
  6 hours dropped), else 5 and 3 minutes; `readStepStartedAt` (`packages/db`, `progress-read.ts`,
  read-only) gives when each application's current step began (its newest status move, else its
  creation). The API sends `estimate: { startedAt, usualMinutes }` (`estimateOf`,
  `apps/api/src/progress.ts`; the usual minutes cached 10 minutes by `cachedFor`) on a queued
  application being tailored or filled and on one being sent, never at `package_ready`; a failed
  read only drops the estimate. The bar's words add "About 4 minutes left", "About a minute left"
  or, past the usual time, "Taking longer than usual" (`timeLeftWords`, `src/progress.ts`), worked
  out in the browser only (`TimeLeft`, `app/time-left.tsx`, every 30 s).
  Since NS-154 also the run inspector (OBS-003): `readRun` (`run-read.ts`) gathers the events
  with the same `traceId` as a feed line, oldest first (at most 200), each with its feed line, its
  offset and its LLM call record copied field by field, plus totals; the API's `GET /feed/run`
  serves it. A feed line with a position offers "Show details" under Activity history
  (`app/run-details.tsx`). No Temporal history yet.
