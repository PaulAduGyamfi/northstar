# History: apps/worker

Moved word for word from AGENTS.md by NS-471: what each ticket built, grouped by area.
 Every rule written here still applies; AGENTS.md summarises the main ones.
Where the two disagree, AGENTS.md and the code win.

- `apps/worker/` (NS-157, ADR-0001): Temporal workflows and activities. The domain task queues
  (`pipeline`, `apply-browser`; RES-001) and `submissionWorkflow`, which waits for the Gate's
  decision as an `approval` signal (or `withdrawn`), then runs the `submitApplication` activity
  on `apply-browser` (10-minute start-to-close, 5 attempts with backoff; `NotApproved` is never
  retried). The activity calls the Apply Gateway and returns plain data; `decide` (plain code)
  finishes, or waits on a durable timer for `InProgress`, `AtsBusy`, `Paced`, `DailyCapReached`
  and `HeldBack` (at most 20 waits, then `gave_up`). Tests run without a server: `decide`, the
  activity on a fake gateway, and Temporal's workflow bundler. Since NS-224 (#229) also
  `src/temporal.test.ts`, on Temporal's time-skipping test server (`@temporalio/testing`, which
  downloads it from `temporal.download`; Paul allowed the host): a run that waits on a durable
  timer survives a worker restart, and a retry after a worker died mid-submit finds the claim,
  each with exactly one submission (fake activities; the real bundle); and `temporalPort` answers
  not delivered and not waiting for a missing workflow over both the test client and the
  worker's own client.
  Since NS-220 also `staleClaimSweepWorkflow` (on `pipeline`): every 5 minutes (input) it runs the
  `sweepStaleClaims` activity per candidate (the gateway's sweep with `dbSweepPorts`; 1 minute,
  3 attempts), continuing as new after 100 passes. A pass that fails all its attempts becomes a
  dead letter (`recordSweepFailure`: kind `apply.stale_sweep`, reason `sweep_failed`, keyed by
  run and pass) and the next pass tries again. Since NS-225 slice 2 the worker process starts it
  (`ensureStaleSweep`) whenever it runs.
  Since NS-226 (slice 1) `submissionWorkflow` takes an `applicationId` and ends visibly: a
  `refused`, `gave_up` or `not_approved` result, or the activity failing all 5 attempts, records
  one dead letter through the `recordSubmissionEnding` activity on `pipeline` (kind
  `apply.submission`, reason `refused_<kind>` / `gave_up_<kind>` / `not_approved_<reason>` /
  `activity_failed` from plain `endingLetter`, the Gate's reasons allowlisted; keyed per run,
  `application:<id>:submit:<runId>`), whose
  `dead_letter.recorded` event is its feed line; the failure is still rethrown. Submitted,
  needs-human and withdrawn endings are already visible and record nothing. Since NS-384 (slice 1)
  the submit call has a one-hour start limit (behind `patched("ns-384-start-limit")`): when no
  browser pool picks it up (sending off), the run ends as `not_started` with one
  `not_started_sending_off` letter. It never sends later by itself, so Paul's choice on the letter
  holds; the approval stays live for a restart (NS-385). Since NS-385 only waits with no known end
  (`InProgress`, `AtsBusy`; `COUNTED_REFUSALS`) count toward the 20; a pause, pacing, the daily cap
  and the undo window don't, and any run stops after `MAX_TOTAL_WAITS` (300) waits, about three days behind a pause (behind
  `patched("ns-385-counted-waits")`). Paul's Try again on an `apply.submission` letter whose run
  ended without sending (`gave_up_*`, `activity_failed`, `not_started_sending_off`) starts the round
  once more, only for his own press within 24 hours and after `REDRIVE_FROM`, on the application's
  newest letter, written after the approval took effect: the starter's pass, on or off, reads `readRedriveRounds` (`packages/db`,
  `submission-redrive.ts`: retried, not yet redriven, the application still `awaiting_approval`, its
  newest stored package with a live approval past its undo window), starts
  `submission:<applicationId>:<packageSha256>:redrive:<letterId>` with the same three ids and
  signals it the approval (`startRedrive`, `client.ts`), then records `apply.submission_redriven`
  keyed per letter (`recordRedrive`), so one Try again starts one run. Since NS-384 slice 2 Status and Activity say
  "Approved, waiting to send: N" while approved applications can't go out
  (`readWaitingToSend`, `packages/db`, `waiting-to-send-read.ts`, read-only: approved rounds past
  their undo window still at `awaiting_approval`, counted only while `auto_apply` is paused,
  sending is off or the browser pool isn't ready; the API's `GET /system/waiting-to-send`, session
  only, a count and a code; words and links in `apps/web/src/waiting-to-send.ts`). Since NS-242 the workflow carries ids only
  (`candidateId`, `applicationId`, `packageSha256`; `inputProblem` refuses any other key, so the
  package never enters Temporal's history), and the activity loads the package with
  `readDecisionPackage` (`packages/db`: the package behind the decision's request, refused as
  `NoPackage` or `Mismatch` unless it is the named hash and application), bound by the worker
  process through the `LoadPackage` port; a refusal ends the run as `not_approved`
  (`NoPackage`, `PackageMismatch`), recorded as a dead letter. An
  `applicationId` that isn't the package's own ends that way too. Since the reader only hands out
  the package the Gate pinned, the gateway's `ContentChanged` withdrawal can't happen through this
  workflow: a hash mismatch leaves the approval live (it covers only the stored package).
  Since NS-225 (slice 1) also the worker process: `pnpm --filter @northstar/worker start` runs
  `src/bin.ts` → `main.ts`, which reads its settings through `loadWorkerConfig` (`config.ts`:
  `TEMPORAL_ADDRESS`, loopback only, default `127.0.0.1:7233`; `TEMPORAL_NAMESPACE`, default
  `default`; `WORKER_APPLY_BROWSER`, unset reading as on since NS-398, since NS-319 slice 2 only the starting setting;
  `WORKER_CHROMIUM_PATH`, an absolute path, required when that is on; plus the pool limits and
  apply pacing), binds the activities to the database
  (`workerActivities`, `wiring.ts`: `pipeline` gets the ending and sweep activities, the browser
  pool only `submitApplication`, its gateway ports bound per call so a file read is the
  submission's own candidate's), and runs one Temporal `Worker` per queue with `workerOptions`:
  `pipeline` with the workflow bundle, `apply-browser` only while sending is on (since NS-319
  slice 2 started and stopped while the worker runs, `src/browser-pool.ts`). Since slice 3 it
  beats for both queues every 30 s (`startHeartbeats`, `src/heartbeat.ts`; the browser pool as
  `enabled: false` while off) into `worker_heartbeat` (`packages/db`, migration 0099: one row per
  candidate and queue, state not history; `recordWorkerHeartbeat`, `readWorkerHeartbeats`; the
  last-seen time and its age on the database's clock, `started_at` the worker's own), and `systemHealth` shows each pool as `worker:<queue>`: running, down
  after 180 s of silence ("Not running: last seen …"), or turned off. Since slice 4 the
  `submitApplication` activity also heartbeats Temporal (`beat`, bound to
  `Context.current().heartbeat`; the step name only) at once, on each browser step the gateway
  reports through its optional, side-effect-free `onStep` port (`open`, `submit`, `close`; a
  throwing hook is ignored) and every 20 s (`BEAT_MS`; the SDK sends at most one per 96 s), and the
  workflow gives it a 2-minute `heartbeatTimeout`, so a worker that dies mid-step is retried in
  about two minutes and the retry finds the gateway's live claim. A failed beat logs its error
  class once per call.
  Since slice 2 also the client helper (`src/client.ts`, over a narrow `TemporalPort`, bound by
  `temporalPort`): `startSubmission` starts `submission:<applicationId>:<packageSha256>`, one run
  per package round (`REJECT_DUPLICATE`, conflict `FAIL`: a repeated start for the round starts
  nothing while Temporal keeps the closed run; a new round after a rejection gets its own; the
  Apply Gateway's claim, not the workflow id, stops a second submission; the input checked by
  `inputProblem`), `signalApproval` / `signalWithdrawn` relay the Gate's decision to that round's
  run (`NotRunning` when none runs; a rejected round's caller sends `withdrawn`), and
  `ensureStaleSweep` starts the one `stale-claim-sweep`
  (conflict `USE_EXISTING`), which `main.ts` does at every start for the one candidate. No caller
  starts submissions yet (the package step's caller).
  Since NS-213 slice 2 (#195 item 2) the Gate's decisions reach the waiting runs:
  `readPackageSignals` (`packages/db`, `package-signal-read.ts`) lists the
  `application_package` rounds whose outcome took effect by the Gate's clock in the last 7 days
  (at most 200 per pass, cycling by request UUID through a durable per-candidate cursor since NS-434): an approval past its undo window and not undone (with its decision id), or
  `withdrawn` for a withdrawal or an effective rejection. A decision still in its undo window is
  never relayed: a run keeps its first decision, so an undo after the signal would end the round
  as `not_approved` for good. `packageSignalRelayWorkflow` (`src/workflows/relay.ts`, on
  `pipeline`, every minute, continuing as new after 100 passes) runs the `relayPackageDecisions`
  activity (`src/activities/relay.ts`), which signals only a round whose run is running and still
  waiting (the submission's `waiting` query, through `TemporalPort.waiting`, which describes the
  run first so a closed one is never queried), so repeated passes add nothing to a run's history.
  It reaches Temporal through the worker's own client (`Context.current().client`; "no such
  workflow" is read from the error class or a gRPC NOT_FOUND, `isNotFound`). A round whose call
  fails doesn't stop the others: the pass fails after trying them all (`RelayRoundsFailed`), and
  one that fails its 3 attempts is a dead letter (`apply.signal_relay`, `relay_failed`, one per
  workflow run). `main.ts` ensures the one `package-signal-relay` (`ensureSignalRelay`) beside the sweep.
  Since NS-280 (slice 2) also `jobPipelineWorkflow` (`src/workflows/pipeline.ts`, on `pipeline`,
  input the two ids only): for one application it runs `tailorResume` (`tailorForJob`, no toggles)
  and `readJobForm` (the job's first Greenhouse link through `readGreenhouseForm` and `saveJobForm`,
  behind the stored `source:greenhouse` switch and breaker; held back, a 429 or a 5xx fails the
  attempt, retried for about 90 minutes, through `readGreenhouseFormResult`; since NS-357 slice 2
  a safe-fetcher refusal every try gets, too big or too many redirects (`isPermanentRefusal`,
  `packages/sources`: `FetchRefused` now carries a `code`; a host that doesn't resolve now isn't
  permanent), is Greenhouse answering and reads as unreadable at once), both only while the
  application is `queued`, then `preparePackage` (files
  with the Gate; at `awaiting_approval` it reads the newest round's stored hash through
  `readPipelineState`, `packages/db`, so a crashed run starts that round instead of filing again)
  and `startSubmission` for that round (already started counts as done). A refused tailor or an
  unreadable form doesn't stop the run: the package step's visible `package.needs_human` says
  what is missing. A step failing all its attempts, or a Gate or move refusal, records one
  `pipeline.job` dead letter per run and the workflow still fails visibly
  (`src/activities/pipeline.ts`; ports bound by `pipelinePorts` in `wiring.ts`; `@northstar/worker`
  depends on `pipeline`, `profile` and `sources` for it). The step order is plain code
  (`runPipeline`, `src/workflows/pipeline-run.ts`), and an activity's error leaves as its class
  name only (`scrubbed`: a database error quotes its parameters).
  Since NS-280 slice 3 its starter: `jobPipelineStarterWorkflow` (`src/workflows/starter.ts`, on
  `pipeline`, every 10 minutes, continuing as new after 100 passes) runs `startPipelines`
  (`src/activities/starter.ts`, ports bound by `starterPorts` in `wiring.ts`). While
  `WORKER_JOB_PIPELINE` (`loadWorkerConfig`, on unless set `off` since NS-398; `WORKER_QUEUE_DAILY_CAP`, 1–25,
  default 25 since NS-381, Paul's decision on #794) a pass runs `queueReadyJobs` at that cap, then reads `readPipelineWork` (`packages/db`,
  `pipeline-state-read.ts`, read-only, at most 50 of each): it starts a pipeline run for each
  `queued` or `package_ready` application, freshest first (`startJobPipeline`, id
  `pipeline:<applicationId>:<round>:<UTC day>`, so one Paul unblocked runs again the next day; the
  round keeps a later round apart once Paul's "Prepare it again" (NS-293) moves a rejected
  application back to `queued`; at most 10 new runs a pass) and the submission run of each open round (an
  application at `awaiting_approval` whose newest stored package's request isn't withdrawn and
  either waits for a decision or was approved within the last hour, `OPEN_ROUND_APPROVED_HOURS`, so
  an edited package's round starts too, but a round whose run already ended is never restarted
  once Temporal forgets it). The hour must stay shorter than the Temporal namespace's retention of
  closed runs (the dev server keeps them about a day), since a repeated start inside it is refused
  only while Temporal still knows the closed run. Since NS-286 (#475) each round the starter or
  the job pipeline started, or found already started, is recorded once (append-only `submission_run_start`,
  `packages/db`), and on every pass, on or off, an approved round that left the window with no
  record (`readMissedRounds`: still `awaiting_approval`, its newest stored package, not withdrawn,
  a live approval that took effect over an hour and under 7 days ago) becomes one `pipeline.round`
  dead letter (`round_never_started`, keyed per round), so it is never a silent drop; nothing
  starts it later. A round whose run Temporal still knows (`TemporalPort.known`: a run held back
  by a pause or its pacing stays at `awaiting_approval`) is recorded instead, never lettered. Off, the pass does nothing else, so a starter left running queues
  and starts nothing; `main.ts` ensures it (`ensureJobPipelineStarter`) only while on. One start
  failing doesn't stop the others; a pass that fails its 3 attempts is a `pipeline.start` dead
  letter (one per run). `src/pipeline-e2e.test.ts` drives a synthetic ready job through the starter
  and the pipeline's activities on PGlite with a fake Greenhouse and Temporal, to a filed package
  and one started submission run, and a second pass adds nothing.
  Since NS-332 also the beta acceptance test, `src/beta-e2e.test.ts`: one synthetic job from a
  stub Greenhouse board to a submitted application through the real paths (the board poll, the
  starter and the pipeline's activities on PGlite, the API's own To approve, resume, decide,
  applications and feed endpoints behind a real sign-in, the decision relay, sending turned on
  through the stored `apply_browser` and the real `browserPool`, then `submitApplication` with
  the real gateway and Playwright driver against a Greenhouse-shaped form on 127.0.0.1, reached
  through a browser route that aborts every other host). Only the ATS and Temporal are fakes. It
  needs Chromium (`NORTHSTAR_E2E_CHROMIUM`, `/opt/pw-browsers/chromium`, or playwright-core's own
  build, which CI installs) and fails rather than skips in CI without one. For it
  `@northstar/worker` has dev dependencies on `@northstar/api` (which exports those endpoint
  factories) and `playwright-core` (test-only: no `src/` code imports it).
  Since NS-372 (slice 1) also `src/loop-faults.test.ts`, the fault-injection test over
  `src/test/loop-harness.ts` (the beta test's synthetic profile, board and fakes, with a fault
  switch per ATS call): the board read and the form read failing (5xx and no answer), a paused
  `source:greenhouse`, `auto_apply` or `adapter:greenhouse`, the same approval relayed twice and a
  posting that closes before submit, each checked to end visibly (a letter, a breaker or switch on
  Status, the withdrawal), to send nothing twice and to recover once the fault clears. No browser:
  its launcher refuses. Since slice 2 also `src/loop-faults-browser.test.ts`, the submit faults in
  the real Chromium against the stub ATS's pages (`src/test/ats-pages.ts`, the beta test's routing):
  a pause carried through to exactly one submission, a form asking a new required question after
  approval, the submit answering 503 or never answering, and a worker dying mid-submit (the live
  claim, then the stale sweep's `outcome_unknown` handoff); the stub never receives an application
  twice. Like the beta test it fails rather than skips in CI without a browser.
  Since NS-374's item 8 slice (#794) also `src/greenhouse-current-board.test.ts`: the same loop in
  the real Chromium against a stub of Greenhouse's current board. The stub has fields with ids
  only, a react-select dropdown whose list renders after typing, its stand-in input, and a
  `method="get"` form that the page's own script sends (`ats-pages.ts`, `board: "current"`). The
  application is sent once and recorded as submitted. When the script doesn't send, nothing goes
  out and the run ends as a `no_confirmation` handoff. The confirmation page stays hand-written
  until Paul records a real one.
  Since NS-374's item 39 slice (#794) also `src/generic-submit-e2e.test.ts`: the general form
  filler end to end in the real Chromium. A watched feed lists one posting on a company's own
  career site (the harness's `FEED_URL`), so the job has no job-site source. The board poll saves
  and scores it, the starter queues it, the pipeline hands it to `prepareGenericPackage`, and the
  page is read and filed. Paul approves it, and `submitGeneric` drives the real generic driver
  with its WebRTC check and guard, and its checking proxy started (it sees no tunnel: the route answers first, and it may resolve and dial nothing). The site is a stub on 127.0.0.1 behind a route on
  the general filler's own context (`src/test/career-pages.ts`); only its DNS answer is a
  stand-in. Its receipt passes `isGenericConfirmation`. The test expects one submission, one
  proof, no handoff and a replay on retry. It also covers the built-in profile-only rule
  (ADR-0050). A form that asks a new question after approval is `form_changed`, with nothing sent.
  Since its part 2 also `src/feeds-scoring-e2e.test.ts`: the worker's board poll pass on PGlite
  over an HN "Who is hiring?" watch and an RSS feed (a fake web shaped like HN's Algolia API and a
  feed). A comment on HN's first-line convention and a "Role at Company" item become ready jobs,
  each scored in the queue band with one fresh-job alert. A comment off the convention and an
  item naming no company stay unscored drafts. A reply and a prohibited site's link are never
  saved, and a second pass reads and scores nothing.
  Since #794 item 39's limits slice also `src/limits-e2e.test.ts`, the limits on the same paths on
  PGlite (only Greenhouse's API, Temporal and the browser, a stand-in `FormDriver`, are fakes):
  the same-company hold (the freshest of two jobs at one company is queued, the other held while
  that application is open and queued once it closes), Paul's `queue_daily_cap` across passes and
  UTC days, and `APPLY_DAILY_CAP` (a second approved application waits `DailyCapReached` with no
  browser opened until a day after the first claim, then goes).
  Since NS-418 (#995) also `src/hands-off-e2e.test.ts`: Paul's hands-off flow in the real
  Chromium over the same harness, with no step of his. A board's job whose form asks only for his
  stored details is found, scored, queued and filed. The built-in "Your profile only" rule
  approves it at filing, and after the undo window it is sent once. "Application sent" is pushed.
  The worker's Google reads pass then runs the inbox steps over a confirmation email from the
  company's saved domain, the application moves to `confirmed` by itself, and that is pushed too.
  A second case sends a form asking the sponsorship question, which his stored setting answers
  (NS-416), with no tap either. A third case stops a package at a narrative question, files the drafted answer, and Paul's one
  approve sends it: the next run banks it and the built-in rule approves the package that reuses
  it. Only the ATS, Temporal, Gmail's REST answers and the push service are fakes, with a stand-in
  for the model's drafting call. The harness's form choice is `FormQuestions` (`loop-harness.ts`,
  also the stub page's `questions`), and `loop` takes an optional answer-draft step.
  Since NS-294 also the board poll: `boardPollWorkflow` (`src/workflows/board-poll.ts`, on
  `pipeline`, a pass a minute like `jobs run`, continuing as new after 100 passes) runs
  `pollBoards` (`src/activities/board-poll.ts`, ports bound by `boardPollPorts` in `wiring.ts`):
  while the board poll is on (since NS-351 Paul's `board_poll` setting in the app, read each pass
  by `boardPollOn`, `src/features.ts`, else `WORKER_BOARD_POLL`; on by default since NS-398; a failed read
  retries the pass) a pass runs `pollDue` (`packages/sources`, the same function and stored `source:<ats>`
  switches, breakers, backoff and quarantine as `jobs run`, so each board is read only when its
  tier says it is due), then `scorePending`, then `alertPass` (an alert pass that throws is logged
  by class and never fails the pass). Off, the pass does nothing. A pass that fails its 3 attempts
  is a `jobs.poll` dead letter (one per run). Since NS-351 `ensureLoops` (`src/client.ts`) always
  starts it, and the `ALERT_*` defaults are read at start whatever the setting: a bad one no longer
  stops the worker, but sends no alerts (`config.boardPoll.alertProblem`, named in the start log;
  the pass still polls and scores). Migration 0133 adds `board_poll` to `feature_setting`'s keys.
  Since NS-355 (slice 1) the pass also runs job embeddings last, as `jobs` does, when the worker
  has a real `OPENAI_API_KEY` (`config.embedding`, with the shared spend caps): `embedForPass`
  (`wiring.ts`) reads Paul's `job_embeddings` and `duplicate_threshold` each pass through
  `embeddingSettings` (now exported by `packages/sources`, with `embedPass`), never stopping the
  worker (on with no threshold is `blocked`), and embeds through one client per candidate behind
  `agent:job-embed`, the `openai` breaker and the spend cap. Its result is the pass's optional
  `embed` (`off`, `blocked`, `failed`, `stopped` or counts; the span's
  `northstar.board_poll.embed`); a throw is logged by class and never fails the poll, and a
  setting that blocks it is named once per process (`warnOnce`, the name only). With a real key a
  malformed `LLM_*_CAP_USD` stops the worker at start, as for drafting. Use the
  worker's poll or `jobs run`, not both at once.
  Since NS-379 the pass keeps scoring's answer: `scoring` (`done`, `no_profile` or
  `no_preferences`) and `scored` (jobs scored) in its result and on the `board_poll.pass` span.
  Since NS-374 item 25 an alert or embedding pass that throws is also one `jobs.poll` letter a
  step a UTC day (`alert_pass_failed`, `embed_pass_failed`, 1 try, key
  `jobs.poll:<candidate>:<step>_pass_failed:<day>`), still never failing the poll; a letter that
  can't be stored is logged by class. A held-back embedding request makes none.
  Since #794 R8 postings a board read but couldn't save (`PassSummary.saveFailed`, `pollDue`) and
  jobs a scoring pass couldn't save (`counts.failed`) are each one `jobs.poll` letter a UTC day too
  (`save_pass_failed`, `score_pass_failed`), only once `FAILING_PASSES` (3) passes that day saw
  them (counted in the worker process; a restart only delays a letter); the pass's result and span
  carry both counts.
  Since NS-356 running both is safe anyway: `pollDue` takes the candidate's board-poll lease first
  (`board_poll_lease`, `packages/db`, `board-poll-lease-write.ts`: `takePollLease` claims or renews
  it for a random holder on the database's clock, `POLL_LEASE_SECONDS` 300; `releasePollLease`), renews
  it before each board and releases it at the end, also after a failure. A pass that can't take it
  reads nothing (`busy`: the worker answers `{ on: true, busy: true }`, `jobs poll` and `jobs run`
  say another board poll is running), and one whose lease went to another pass stops before its
  next board. A board that answers OK with no postings counts up `company_watch.consecutive_empty`
  (a poll with postings, a failure or Paul's retry sets it back to 0; `source.polled` carries it
  as `empty`), and from `EMPTY_AFTER` (5, `packages/domain`) Status shows it as degraded ("…has
  shown no jobs 5 times in a row. It may have moved…"); it keeps being polled.
  Since NS-355 (slice 2) also interview prep planning: `prepPlanWorkflow`
  (`src/workflows/prep-plan.ts`, on `pipeline`, hourly, continuing as new after 100 passes) runs
  `planPrep` (`src/activities/prep-plan.ts`, ports from `prepPlanPorts` in `wiring.ts`): the plan-and-file
  half of `funnel prep`, now `planPrep` in `packages/funnel` with `storedPrepPorts`, over stored busy
  time only (no Calendar read or write; approved plans still go to Google through `funnel prep`).
  Off unless `WORKER_PREP_PLAN=on`; then `loadWorkerConfig` reads its settings as `config.prep`
  and, like the command, needs `PREP_TIME_ZONE` or `ALERT_TIME_ZONE` (never the machine's zone: a
  proposal is stored once per interview). A missing or bad one never stops the worker, starts no
  loop and is named in the start log. With it on, `--busy-from-calendar` comes too late for
  interviews the loop already planned. A pass answers counts only; one failing its 3 attempts is a `calendar.prep_plan` dead
  letter (one per run). `ensureLoops` starts it while the settings read.
  Since NS-427 (item 3) an unset `WORKER_PREP_PLAN` is on once `PREP_TIME_ZONE` or
  `ALERT_TIME_ZONE` is set, and off, with nothing in the start log, without one; `off` always wins.
  Since NS-295 (slice 1) also the setup check, `pnpm beta:check` (`bin.ts check` → `src/check/`):
  `gatherFacts` (`facts.ts`, ports for the files, database and Temporal) reads only names, yes/no
  answers and counts (`settingNames` keeps the text before each `=` in `.env`; `settingsFacts`
  tests the apps' values and never returns them), `checkItems` and `renderReport` (`report.ts`)
  word them, and `runCheck` (`run.ts`) binds the real ports, read-only (it never creates the
  candidate). Database updates come from `readMigrationState` (`packages/db`, migration 0118's
  `northstar_applied_migrations()`, a count only). Since NS-313 its safety switches follow the
  Status page: a switch for a feature Northstar doesn't have shows only while it is still paused
  (`showsSwitch`, `NOT_BUILT_SWITCHES` in `packages/domain`, `unbuilt-switches.ts`; the web app's
  copy is held equal by `unbuilt-switches-parity.test.ts`). Since NS-344 it also says, as a line to
  set up and never a failure, when `WORKER_CHROMIUM_PATH` names Playwright's headless shell
  (`isHeadlessShell`: the path's text only, never run), which the general filler can't use
  (ADR-0042). Since NS-378 it no longer reads as clean while nothing can go out:
  - Checking for new jobs, preparing and sending off, or sending on with no Chromium named, are
    each to set up (○).
  - So is a `WORKER_CHROMIUM_PATH` whose file isn't there or can't be run (`browserRuns`:
    `stat`, then `access(X_OK)`; never run, never printed).
  - So are the factual answers until both `REQUIRED_FACTUAL_FIELDS` are given.
  - So is notifications, until the `PUSH_VAPID_*` pair is set and a browser gets them.
  - With the database unread or a worker setting that won't load, one line says the switches and
    notifications weren't checked; the browser file is still judged. Subscriptions are counted
    only (`countLivePushSubscriptions`), never read.
  Since NS-295 slice 2 also `pnpm start` and `pnpm stop` (`bin.ts launch|stop` → `src/launch/`):
  `launch` (`run.ts`, plain code over ports) runs the check's settings stage (`check --settings`,
  no database or Temporal, problems only), `docker compose -f docker-compose.yml up -d --wait`,
  `db:migrate`, the check's `--ready` stage (problems only, plus one line when something is still
  to set up), a build, then the API, the web app and the worker side by side (`nodePorts`,
  `node-ports.ts`): each line labelled `[server]`, `[app]` or `[worker]`, structured info lines
  and Next.js's own address left out (`shownLine`, `output.ts`), and the link
  (`http://northstar.localhost:3100`) printed once the app answers. A failed step prints one plain
  sentence with the command that shows the details. Ctrl-C stops the three (ended after 10 s) and
  keeps the data; an app that stops by itself stops the rest. The launcher passes no setting on:
  each child loads its own. `stopStack` runs `docker compose -f docker-compose.yml stop`, never
  `down`.
  Since #794 (Paul: "There shouldn't be anything for me to do besides login and test it out") its
  first step is the first run (`first-run.ts`, `prepareSettings`, ports in `settingsPorts`):
  - It makes `.env` and `.env.app` from `.env.example`'s two parts when either is missing (`wx`,
    mode 600). A file that exists is never made again.
  - It fills only a line still holding `change-me`: the database owner's password (also in
    `DATABASE_MIGRATION_URL`), `DATABASE_URL`'s password, and the sign-in key's
    SHA-256. The key itself is printed once, only after its file is written, and "Sign in with the
    sign-in key shown above." follows the link.
  - Also `VAULT_MASTER_KEY_FILE`: `~/.northstar/vault.key`, 32 random bytes, folder 700 and file
    600, an existing file kept.
  - Only while no active line sets them: the three `PUSH_VAPID_*` lines (a P-256 pair, subject
    the project's public page) and `WORKER_CHROMIUM_PATH` (Playwright's newest full Chromium,
    else the system's; never its headless shell, only looked at with `browserRuns`). Each says
    so in one line, since an existing file gets them too. Push lines set empty stay off.
  - While `ANTHROPIC_API_KEY` is still the placeholder, every start asks for it, input hidden
    (the app tells Paul to start again to be asked). A skip, no terminal or a key that isn't one
    line of plain characters leaves the placeholder, and the AI steps are off.
  - The extension key, the Google clients and the OpenAI key stay Paul's.
  - After `db:migrate`, `appLoginCommand` runs `docker compose -f docker-compose.yml exec -T
    postgres psql` as the owner. It gives `northstar_app` LOGIN and a SCRAM verifier of
    `DATABASE_URL`'s password, sent on stdin (never the password or an argument), only while the
    role can't log in, so a password Paul set stays. Since NS-430 it also does so when this start
    wrote that password anew (`.env.app` made again), so a role left with the old one recovers.
  - Since NS-430 `pnpm beta:check` counts finding companies by itself (`discoverySeedOn`, the
    `source:discovery` switch not paused) as somewhere to find jobs, as the web's `companySource`
    does, and a refused database login points to `pnpm start`.
  No secret is printed but the sign-in key, and none is logged.
- The job-data provider's poll (NS-527, `src/workflows/provider-poll.ts`,
  `src/activities/provider-poll.ts`, `providerPollPorts` in `wiring.ts`): one pass every
  `providerPollMinutes(JOB_DATA_DAILY_REQUESTS)` (6 hours at the default 4) on `pipeline`, started
  by `ensureLoops` only while `JOB_DATA=on` with a real key (else `loopsNotStarted` records it
  off). A pass holds the board poll's database lease (busy: again in 5 minutes), runs
  `providerPass` (renewing the lease before the first save and every 20), and scores after any
  save (`scoreSavedJobs`, shared with the board poll). Three failed attempts are one
  `jobs.provider` letter a pass (`provider_pass_failed`, its own words). Status lists it as
  `provider_poll` (migration 0187 widens the loop table's CHECK); its breaker open reads failed.
- Quieter `pnpm start` output (NS-534). Temporal's SDK logs through the worker's one-line JSON
  (`apps/worker/src/temporal-log.ts`, installed in `main.ts` just before the worker's connection),
  so its bundler report and state changes are info lines the launcher leaves out. A failed
  activity is one line with its name and the error's class, and the setting to check when our
  activity worded the error with one; another error's message is never kept. `serviceLines`
  (`launch/output.ts`) prints the same structured problem (same words, cause and workflow) once an
  hour, with how many were left out, and Next.js's "couldn't reach the server" dump as one line.
- What the site answered to a send (NS-553): `siteAnswer` (`launch/output.ts`) turns the gateway's
  "Ashby post-click network" codes and the driver's "Lever post-click form" line into one plain
  line a press. It says only what Northstar saw, with the same caution each time, since a form can
  leave after the watching ends. Never counted as a repeat, and never page text.
