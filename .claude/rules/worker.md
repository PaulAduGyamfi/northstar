---
paths:
  - "apps/worker/**"
  - "packages/domain/**"
---

# Temporal workers and the domain (ADR-0001, ADR-0007)

`apps/worker` exists since NS-157: the `pipeline` and `apply-browser` queues (`src/queues.ts`),
`submissionWorkflow` and its plain `decide` step (`src/workflows/`), and the Apply Gateway
activity (`src/activities/apply.ts`); since NS-220 the stale-claim sweep (`src/workflows/sweep.ts`,
`src/activities/sweep.ts`); since NS-226 a submission's ending that only Temporal's history
would show becomes a dead letter (`src/workflows/ending.ts`, `src/activities/ending.ts`). Workflow code may import only `@temporalio/workflow`, plain
code and type-only imports: the bundle test (`bundleWorkflowCode`) fails otherwise. Since NS-225 (slice 1) the worker process: `src/main.ts`
(entry `src/bin.ts`, the only file that reads `process.env`), its settings in `src/config.ts`
(`loadWorkerConfig`) and the bound activities in `src/wiring.ts` (`workerActivities`); since
slice 2 the client helper `src/client.ts` (start a submission once per package round, relay the
Gate's decision as a signal, ensure the one sweep). The workflow id is not the double-submit
guard (Temporal forgets closed runs after retention): the Apply Gateway's claim is, so never drop
it trusting the id. Since slice 3 each pool beats every 30 s (`src/heartbeat.ts`) into
`worker_heartbeat`, which Health reads; a new queue beats too (add it to the table's CHECK and
`WORKER_QUEUES`). Since NS-360 slice 2 the browser pool's beat also carries its readiness
(`browserReadiness`: `no_browser` from the pool's `no_chromium` state, `headless_shell` from
`isHeadlessShell` on `WORKER_CHROMIUM_PATH`'s text; since NS-367 `start_failed` and
`setting_unreadable` from the pool's own states), so Status says what to set up without
reading a file; never put the path in the beat. A pool that isn't running while sending may be on
never reports `off`. Since slice 4 the submit activity heartbeats Temporal every 20 s and on each
browser step (2-minute `heartbeatTimeout`; the gateway's claim, not the timeout, stops a second
submission); a heartbeat carries the step name only, never a
value. Since NS-213 slice 2 the package decision relay (`src/workflows/relay.ts`,
`src/activities/relay.ts`) signals waiting submission runs from `readPackageSignals`: only
decisions past their undo window, and only runs whose `waiting` query says they still wait.
Since NS-193 slice 3 the handoff notifier (`src/workflows/notify.ts`, `src/activities/notify.ts`,
ports in `src/notify-ports.ts`) pushes each new open handoff once: it claims before it sends,
claims nothing while `push` is off or no browser listens, reports a claim with no result as a dead
letter instead of re-sending, and `main.ts` starts it only while the `PUSH_VAPID_*` settings are
set (its activities stay registered, so a notifier started earlier does nothing when they're not).
Since NS-199 item 1 slice 2 the same pass also pushes fresh-job alerts after the handoffs, read
only through `readFreshAlertsToNotify` (never a held alert, never one over an hour old) and
claimed through `claimFreshJobNotification`; a stale claim's dead-letter subject comes from its
key (`apply_handoff:<id>`, `job:<id>` or, since NS-204 slice 2, `approval:<id>`), and a key of an
unknown kind is never guessed into one. Since NS-204 slice 2 the pass also pushes requests newly
waiting in the Queue, between handoffs and fresh jobs (`src/activities/notify-approvals.ts`): at
most 5 alone a pass, then the rest claimed and covered by one `approvals_waiting` push, so each
request is pushed once; a push never approves. Since NS-353 routine requests (`routineRequests`: answers, prep plans,
nudge replies) are left out of those pushes and share one `quick_items` push at most once a UTC day
(`quickItemsPushedToday`); a failed routine read pushes them one by one rather than not at all.
Since NS-374 item 23 the pass also pushes a company's reply and an application Northstar sent,
after waiting requests and before fresh jobs, with the same claim-first rules; their stale claims'
letters are on `mail_classification:<id>` and `application:<id>`. Since #794 a company
confirming an application comes next (`confirmedToNotify`, `claimConfirmed`), letters on
`application:<id>`. Last of all it sends one
"needs your attention" push counting what waits for Paul (`attentionToNotify`, at most one an
hour); its letters, and a stale attention claim's, are on `candidate:<id>`, since the claim names
an event, not something Paul knows.
Since NS-280 slice 2 the job pipeline (`src/workflows/pipeline.ts`, `src/activities/pipeline.ts`)
takes one application from queued to a filed package and its submission run: ids only in
history, tailor and form only while `queued`, the form read behind `source:greenhouse`, and a
rerun at `awaiting_approval` starts the stored round instead of filing again
(`readPipelineState`). Paul being needed is `package.needs_human`; any other stop is a
`pipeline.job` dead letter. Since NS-316 slice 8b a job with no job-site source goes to the general
filler: `preparePackage` answers `generic` (never for a site Paul applies to himself, NS-393:
Google careers, Deloitte and (NS-464) Apple stop at `apply_by_hand` and no browser opens them), and the workflow
runs `prepareGenericPackage` on the
`apply-browser` queue (`src/activities/generic-prepare.ts`, behind
`patched("ns-316-generic-producer")`). The page, its map and Paul's values stay in that activity:
only ids and codes cross Temporal. Hand it over only while a browser can run (`genericReady`);
otherwise the `pipeline` pool records `browser_off` (sending off) or `no_browser` (sending on, no
browser named; the wording sweep, 2026-12-10) itself, so no task waits on a stopped pool. A
filed generic round (`packageKind: "generic"`) starts its submission run since slice 8c (behind
`patched("ns-316-generic-submit")`), which waits for Paul's decision like any round: no policy can
approve one.
Since NS-280 slice 3 its starter (`src/workflows/starter.ts`,
`src/activities/starter.ts`) acts only while the job pipeline is on (default on since NS-398, Paul on #842; its pass does
nothing while off). Since NS-319 (ADR-0035) the starter runs whenever the worker does, and each
pass reads the setting in effect (`jobPipelineSetting`, `src/features.ts`: Paul's stored
`feature_setting` from Settings → "What Northstar does for you", else `WORKER_JOB_PIPELINE` /
`WORKER_QUEUE_DAILY_CAP`, the starting settings in `config.featureEnv`); a failed read retries the
pass and never counts as on. A setting read once at start can't follow the app: a new one is read
per pass the same way. On, it queues ready jobs at the daily cap (never over 25), starts one
pipeline run per queued (or `package_ready`) application and UTC day, and starts each open round's submission run (pending, or approved within the hour: never restart an older approval's round, whose run may have ended). The hour (`OPEN_ROUND_APPROVED_HOURS`) must stay shorter than how long the Temporal namespace keeps closed runs (the dev server keeps them about a day): inside the window a repeated start is refused only because Temporal still knows the closed run. Never lengthen the window past that retention, and never shorten the retention below it. Since NS-286 each round the starter or the job pipeline started (or found already started) is recorded once (`submission_run_start`), and an approved round that left the window with no record is one `pipeline.round` dead letter (`round_never_started`), checked on every pass whether the pipeline is on or off; nothing starts it later. Before the letter the starter asks Temporal whether the round's run is known (`TemporalPort.known`, a describe only): a run held back by a pause or its pacing still sits at `awaiting_approval`, so a known run is recorded and never lettered (the letter sends Paul to apply by hand, which must never race a live run). Off stops
new runs only: runs already started finish, and `auto_apply` is the immediate stop. A file value other than `on` or
`off` reads as off, never as the default.
Since NS-281 slice 3c-2 the `preparePackage` activity banks Paul's approved answer drafts before it
builds a package, and while answer drafts are on (since NS-319 slice 3 Paul's stored
`answer_drafts`, read by `answerDraftsOn` each time a package stops, else `WORKER_ANSWER_DRAFTS=on`;
default on since NS-398; a failed read fails the step, never counts as on; nothing without
a Claude key, `config.draftingLlm`) drafts
answers for the questions a stopped package left, in its own `draftAnswers` activity (one attempt,
20 minutes, behind `patched("ns-281-answer-drafts")`; a failure is the run's letter, never a failed
run, though a timed-out attempt may still file its draft, which a later run counts as drafted; `src/activities/answers.ts`, `answerDraftPorts` in `wiring.ts`): about
`MAX_ANSWER_DRAFT_CALLS_PER_DAY` a UTC day (concurrent runs may go a few over), through the
gateway behind `agent:answer-draft`, the breaker and the spend cap, each draft filed with the Gate
for Paul (never auto-approved). A question it gave up on is a `pipeline.answer_draft` letter, passed
over until Paul retries it. Banking and drafting each record a span (`pipeline.answers_bank`,
`pipeline.answers_draft`; counts and codes only). Labels and drafts stay in the activity: never in
a workflow input, result or error.
Since NS-374 item 10 the package step also binds the question-confirm step (`confirmPorts`,
`wiring.ts`), only with a Claude key: behind `agent:question-confirm`, the breaker and the spend
cap, at most `MAX_CONFIRM_CALLS_PER_DAY` a UTC day, one `pipeline.confirm` span a call (outcome
only, never the label). A pick still counts `new` for the Gate; never let it count as reuse.
Since NS-390 slice 3 the same draft step first drafts a cover letter, only with a Claude key and
while Paul's `cover_letters` setting is on (`coverLettersOn`, read each time; else
`WORKER_COVER_LETTERS`, else on like the other AI steps; a failed read drafts nothing): at
most `MAX_COVER_LETTER_CALLS_PER_DAY` a UTC day, once per application, a `pipeline.cover_letter`
letter when it gives up, and its failure only marks its span, never the answer drafts. A stored
letter makes the run prepare the package once more (`reprepare`, behind
`patched("ns-390-letter-reprepare")`); never a second draft in the same run. Since #816 a general
filler job's letter (its stored page wants one) makes the run hand the job to the general filler
once more (`genericReprepare`, behind `patched("ns-390-generic-letter-reprepare")`), on the browser
pool as the first time; a second hand-off is the same `generic_loop` letter.
Since NS-320 slice 3 Gmail and Calendar are read with Paul's stored read-only grant
(`src/workflows/google-reads.ts`, `src/activities/google-reads.ts`, ADR-0040): the inbox every 15
minutes and interview detection hourly, on `pipeline` like the board poll, started only while the
reads client and the vault key are set (no Claude key needed since NS-374 item 38: without
one, mail only the model could sort waits unsorted, with no letter, and grading is off). The token is swapped
inside `packages/gateways` for each pass and held only in its ports: never in a workflow input,
result, error or log; a failure leaves its error's class, or a wrong setting's name (NS-534: Temporal's
own logs go through `src/temporal-log.ts`, which never keeps another error's message). A pass asks nothing while `google_reads`
is off, nothing is connected, the grant is broken or the `google` breaker is open, and pausing
stops a pass under way (`pausableReads`: each Gmail and Calendar read asks the switch first). A
grant the worker can't open is one `grant_unreadable` letter a run, never a silent skip. It runs
`runInboxWith` and `runInterviewsWith`, the commands' own code: never fork their steps here.
Since NS-375 the inbox pass keeps the run's report (`inboxStops`): a step stopped partway by a fault
is one letter a step a day and reads as trouble on Status; never drop the report, and never letter
a step held back on purpose (`HeldBack`, `RecruiterExtractOff`) or an outage the breakers already
show (`GmailError`, `LlmTransportError`, `CalendarUnavailable`). Since NS-538 slice 4c-3b the pass also
closes outreach follow-ups whose company wrote back (`withFollowUpStop`, every pass that gets that
far); a failed stop is the `outreach` step's letter (`inbox_outreach_stopped`). A refusal no breaker counts
(`GmailRefused`, `LlmRefused`, a refused Calendar read) is a fault, never an outage, and the
interviews pass keeps detection's report too (`interviewStops`, 2026-12-10 pass, #794).
Since NS-357 an upstream answer that won't change on a retry (`permanentReason`,
`src/permanent.ts`: a Google refusal, a non-retryable Claude error) is thrown as a non-retryable
`PermanentFailure` (`PERMANENT`, `src/workflows/types.ts`, listed in the workflow's
`nonRetryableErrorTypes` too) and becomes its own letter (`isPermanentFailure`). Today only the
Google reads use it, for Google's refusals only (their letter names Google); add a kind there only for an answer that truly can't change, since anything
not named stays retryable. `permanentReason` also names a permanent `FetchRefused`
(`fetch_refused`, slice 2), which the job pipeline's form read takes as an unreadable form, never
a thrown failure or a letter: Greenhouse answered, and the package step's needs-you line says so.
Answer drafts (slice 3) bind `isRequestRefusal` (400, 413 or 422 only, never the key's or the
model's 401, 403 or 404) as the drafter's `isRefusal`: that question becomes a `model_refused`
letter and the run stops, so a cause every question shares costs one letter a run.
Since NS-415 slice 3 approved replies go into Gmail drafts and approved prep plans onto
Northstar's calendar with Paul's stored write grant (`src/workflows/google-writes.ts`,
`src/activities/google-writes.ts`, ADR-0052), every 5 minutes on `pipeline`, started only while
the writes client and the vault key are set. They run `runDrafts` and `writePrep`, the commands'
own code over `packages/funnel`'s `write-ports.ts`: never fork their steps here. The grant is
swapped only when something approved waits, through `storedComposeAccess` or
`storedCalendarAccess`, so the token goes straight into the writer's own type; never take a raw
token, and never let the read loops or the verification port name the write grant (the boundary
test). Nothing is ever sent.
Since NS-322 slice 5b the read grant also serves the account steps' verification wait
(`src/verification-port.ts`, `createVerificationPort`, ADR-0040 item 6's third use): read-only,
for one window, the token held in memory per window (at most 8) and dropped at its end, on a
resend or a failed wait, never in Temporal's history, a span or an error. It builds its own Gmail
reader through `pausableReads`: never take a reader from a caller. It opens no window when reads can't happen. Since
NS-322 slice 3d-2b its caller is the account steps (`accountStepsPorts`, `wiring.ts`), bound into
submissions only while the stored reads are set up; the vault key is read from its file per run.
Since NS-601 the Greenhouse send path uses the same port for the form's emailed security code
(`formEmailCode`), bound with no `pick` (an email with several codes is Paul's) and with
`closeWindow`, which ends a window the gateway gave up on so it can't overlap the next send's.
Since NS-194 its optional `pick` puts an email with several codes or links to the
`verification-extract` route (`verificationPickPort`: one gateway per candidate behind
`agent:verification-extract`, the breaker and the spend cap, bound only with a Claude key). The
model answers an index only; the catcher keeps the secret and checks a picked link, and any
failure is the same handoff. Never pass the model's answer anywhere but the catcher.
Since NS-391 slice 3d-2 an Oracle package's code sign-in uses the same port (`oracleStepsPorts`,
through `dbOracleSteps`), bound under the same condition; the gateway caps its wait to the run's
time. Never bind its `keyForQuestion` to anything but the pipeline's own factual rule:
`oracleQuestionRule` (NS-391 slice 4b), which reads Paul's settings and the job's company when the
run starts.
Since NS-294 the board poll (`src/workflows/board-poll.ts`, `src/activities/board-poll.ts`) runs
only while the board poll is on (since NS-351 Paul's stored `board_poll`, read each pass by
`boardPollOn`, else `WORKER_BOARD_POLL`; default on since NS-398; its pass does nothing while off; a failed
read retries the pass and never counts as on; `ensureLoops` always starts it): a pass a minute runs `pollDue` with the stored `source:<ats>` switches and breakers (each
board only when its tier is due), then scoring, then the fresh-job alert pass (whose failure never
fails the pass; a bad `ALERT_*` default skips alerts only, named in the start log). It heartbeats every 20 s (2-minute `heartbeatTimeout`), and a second pass for
the same candidate in the same process reads nothing (`busy`); since NS-356 so does a pass while
another process (`jobs run`) holds the database board-poll lease (`pollDue`'s `busy`). It runs on `pipeline`, not a
`sourcing` queue: that queue needs its own heartbeat row (a migration) and pool limit, and waits
for its own ticket. A pass failing its 3 attempts is a `jobs.poll` letter. Since NS-355 a pass
with a real OpenAI key (`config.embedding`) runs job embeddings last (`embedForPass`): Paul's
setting read each pass, nothing sent unless it is on with a threshold, one client per candidate
behind the switch, breaker and spend cap, and a throw logged by class, never a failed poll.
Since NS-374 item 25 an alert or embedding pass that throws is also one `jobs.poll` letter a step a
UTC day (`stepLetter`, best effort): never only a log line, and never a failed poll.
Since #794 R8 postings a board read but couldn't save (`pollDue`'s `saveFailed`) and jobs scoring
couldn't save (`counts.failed`) are each one `jobs.poll` letter a UTC day (`save_pass_failed`,
`score_pass_failed`) once `FAILING_PASSES` (3) passes that day saw them, counted in the process:
one failure is often a blip the next pass clears. Never letter on the first, and never fail the poll.
Since NS-374 item 32 a pass with a Claude key (`config.draftingLlm`) reads drafts again before
scoring (`draftExtractStep`, `completeDrafts`): a few a pass within a daily limit, one gateway per
candidate behind `agent:job-extract`, the breaker and the spend cap; a throw is logged by class and a
`drafts_pass_failed` letter a day, never a failed poll.
Since #794 (item 30's backfill) a pass also reads saved Workday and SmartRecruiters jobs'
descriptions again before scoring (`backfillDescriptions`, bound in `boardPollPorts` with no key):
2 a pass behind each `source:<ats>` switch and its own `source:<ats>:details` breaker, each job recorded once; a throw is a
`backfill_pass_failed` letter a day, never a failed poll. Since
NS-379 the pass keeps scoring's answer (`scoring`, `scored`; codes and a count only): never throw
it away, since a pass with no resume or preferences scores nothing. `ensureLoops`
(`src/client.ts`) starts every long-running workflow by its setting; a new one goes there.
Since NS-382 the daily discovery loop (`src/workflows/discovery-seed.ts`,
`src/activities/discovery-seed.ts`) runs `seedBoards`, `jobs discover`'s own function, once a day
on `pipeline`, always started by `ensureLoops`: each pass reads Paul's `discovery_seed`
(`discoverySeedOn`: stored, else `DISCOVERY_SEED`, else on, Paul's choice on #794), and the
`source:discovery` switch, each ATS's switch, the found boards' breakers and the shared daily cap
stay `seedBoards`' own. Counts and a status code only cross Temporal; a pass failing its 3
attempts is one `jobs.discover` letter a run. Never fork `seedBoards`' steps here.
Since NS-374 (#794 item 31) the posting liveness loop (`src/workflows/posting-check.ts`,
`src/activities/posting-check.ts`) runs `checkPass`, `jobs check`'s own function, hourly on
`pipeline`, always started by `ensureLoops`, with the same due rule (`checkWindow`). It has no
setting: each job site's `source:<ats>` switch and breaker are `checkPass`' own. Counts only cross
Temporal; a pass failing its 3 attempts is one `jobs.check` letter a pass. Keep it its own loop:
never fold it into the board poll, where a failing check would hold the poll back or hide.
Since NS-515 a pass that ran then prunes provider postings past their retention window
(`prune`, `pruneExpiredProviderPostings`, its own `provider.prune` span, counts only); a prune that
throws is logged by class and never fails the pass.
It has no lease across processes (the `running` set covers one worker): `jobs check` run beside it
could count two quick closed answers as two in a row, so the docs say not to run both.
Since NS-527 the job-data provider's poll (`src/workflows/provider-poll.ts`,
`src/activities/provider-poll.ts`) asks the provider once a pass for the day's new postings
matching Paul's preferences (`providerPass`), on `pipeline`, every `providerPollMinutes` of the
daily request cap, started only while `JOB_DATA=on` with a real key. A pass holds the board poll's
database lease (never without it: one sourcing pass at a time, so two can't both pass the client's
caps; renewed before the first save and every `RENEW_EVERY` saves, and a lost lease stops the
saves), scores after a save, and is one `jobs.provider` letter a failed pass (its own words: it
runs every few hours). Nothing that can throw follows the paid request but the saves, each
counted, and a failed lease release is logged, never thrown, so a retry never spends another
request. Never let it call discovery or the watchlist, and never name the provider in what
Status shows.
Since NS-355 slice 2 the prep planning loop (`src/workflows/prep-plan.ts`,
`src/activities/prep-plan.ts`) runs `funnel prep`'s own `planPrep` hourly over stored busy time:
it proposes and files plans with the Gate, never reads or writes a calendar, and starts only while
`WORKER_PREP_PLAN` is on and a zone Paul named reads (`config.prep`; never the machine's zone, since a
proposal is stored once per interview; a missing or bad setting is named in the start log, never
stops the worker). Since NS-427 an unset `WORKER_PREP_PLAN` is on once `PREP_TIME_ZONE` or
`ALERT_TIME_ZONE` is set, and off (silently) without one; `off` always wins. Never derive the
default from the machine's zone. Never fork `planPrep`'s steps here; writing approved plans stays with `funnel prep`.
Since NS-351 slice 3 each loop's pass records its last outcome for Status (`recordingLoopPasses`,
`src/activities/loop-pass.ts`, wrapping the `pipeline` pool's loop activities in `wiring.ts`;
`LOOP_ACTIVITIES` reads each result as `ran` or `off`, a throw as `failed`): no workflow change, and
a record that fails is logged by class, never failing the pass. At start the worker records an
`off` pass for each loop its settings leave unstarted (`loopsNotStarted`, `src/client.ts`; keep it
in step with `ensureLoops`). A new loop goes in `WORKER_LOOPS`
(`packages/domain`), `LOOP_ACTIVITIES`, the table's CHECK and the web's `LOOP_NAMES`.
Since NS-295 `bin.ts check` runs the setup check (`src/check/`, `pnpm beta:check`): read-only,
it connects as the app and never creates the candidate; it handles names, yes/no answers and counts
only (a setting's value is tested where it is read and never kept or printed; `.env` is read for
names only), and every problem's line names the one command that fixes it, in plain words. Its safety switches follow the Status page (NS-313):
`showsSwitch` from `packages/domain` (`unbuilt-switches.ts`) leaves out a switch for a feature
Northstar doesn't have unless it is still paused; change that list there, never here.
Since NS-344 it warns, without failing, when `WORKER_CHROMIUM_PATH` names Playwright's headless
shell (`isHeadlessShell`, `facts.ts`): it reads the path's text only, never runs the file, and
never prints the path. Since NS-378 it also asks whether that file is there and may be run
(`browserRuns`, `run.ts`: `stat` and `access(X_OK)` only, never running it), and the switches that
keep every application from going out (finding jobs, preparing, sending), both factual answers and
notifications (the `PUSH_VAPID_*` pair and a subscribed browser) are each a ○ while missing; answer
drafts stay optional. Never let the check read as clean while nothing can go out.
Since NS-320 slice 4 it also says whether Gmail and Calendar are connected (`readGoogleGrantStatus`,
read apart so a database waiting for its update says "unknown"), never failing on it: reading
them is optional.
Before building, `pnpm start` runs `scripts/start.sh` and `scripts/update-on-start.mjs`.
Keep the checkout lock across launch, the clean main and protected branch checks, and
the install retry marker. Exercise updates only in temporary copies.
Since NS-295 slice 2 `bin.ts launch` is the launcher and `bin.ts stop` is `pnpm stop`
(`src/launch/`): plain steps over ports, tested on fakes. The launcher passes no setting on
(each app it starts loads its own), runs compose only as `docker compose -f docker-compose.yml
up -d --wait`, `… stop` (never `down`) and, since #794, `… exec -T postgres psql` for the app's
login, and every failure is one plain sentence with the command that shows the details; keep it
that way. Its first run (`first-run.ts`, #794) makes the settings files and keys: it fills only a
line still holding `change-me` (the push and Chromium lines only while none is active), never
makes a file that exists, writes mode 600, prints no secret but the sign-in key once (after its
file is written), and gives `northstar_app` a SCRAM verifier on stdin only while it can't log in,
or (NS-430) when this start wrote `DATABASE_URL`'s password anew and the file still holds exactly
it when the login is given (`appPasswordSha256`), so an edit of Paul's in between is kept.
Never let it replace a value Paul set, print or log another secret, or put a password in a
command's arguments. Its tests use files in memory (`src/test/settings-files.ts`) or a temp folder,
never the repo's own settings files.
Since NS-224 `src/temporal.test.ts` runs the real workflow bundle on Temporal's time-skipping
test server (worker restarts, a retry after a mid-submit crash, not-found over both clients), in
the normal `test` script so CI runs it; its test-only workflow lives in `src/test/` (excluded from
the build).
Since NS-332 `src/beta-e2e.test.ts` is the beta acceptance test: one synthetic job from a found
board posting to a submitted application through the real paths (only the ATS and Temporal are
fakes; the browser reaches the 127.0.0.1 stub through a route that aborts every other host). It
fails rather than skips in CI without Chromium. Never loosen its assertions to get green: a change
that breaks it breaks the loop Paul tests. `playwright-core` is a test-only dev dependency here:
`src/` code other than tests never imports it, and the pool's browser comes only from
`launchFormDriver` or, for the general filler (NS-316 slice 7c), `launchGenericDriver` behind its
checking proxy with `genericAddressChecks`. `src/generic-browser-e2e.test.ts` shows in a real
Chromium that neither a direct loopback request nor a redirect hop reaches a local server; its
proxy resolves and dials nothing, so it never touches the network. Since NS-342 it also shows a
page's WebTransport sends no UDP datagram to a local listener; that case turns off Chromium's
`LocalNetworkAccessChecks` so only the proxy stands in the way, and keeps a positive control with no
proxy. Never turn that feature off in the product's own launch.
Since NS-372 `src/loop-faults.test.ts` and `src/loop-faults-browser.test.ts` (real Chromium, the stub
pages in `src/test/ats-pages.ts`) inject one fault at a time into the same loop (its harness in
`src/test/loop-harness.ts`): each fault must end visibly, send nothing twice and recover. Like
the beta test, never loosen it to get green; a bug it finds gets its own issue.
Since NS-374 (#794 item 8) `src/greenhouse-current-board.test.ts` drives the same loop against
Greenhouse's current board shape (`board: "current"`: fields with ids only, a react-select
dropdown, a get form its own script sends). Keep that stub on the 2026-12-02 recording's
structure. Change it only with a new recording, never to make the driver pass.
Since NS-374 (#794 item 39) `src/generic-submit-e2e.test.ts` drives the general form filler the
same way: a feed's career-site posting through the read, the filing, the approval and
`submitGeneric` in a real Chromium, with the real WebRTC check and guard and its checking proxy started (it carries no traffic: the route answers first; the proxy's own rules are `generic-browser-e2e.test.ts`'s and its own tests'). Its
launcher (`routedGenericLaunch`, `src/test/career-pages.ts`) changes only the career site's DNS
answer; never loosen any other check there to make it pass.
Its part 2, `src/feeds-scoring-e2e.test.ts`, runs the board poll pass over an HN watch and an RSS
feed to scored jobs and unscored drafts; it reads the readers' answers, never their parsing rules.
Since NS-391 `src/oracle-e2e.test.ts` drives an approved Oracle package the same way. It uses the
synthetic flow in `src/test/oracle-site.ts` (structure from `specs/NS-391/recorded-oracle.md`,
with the full recorded section 1), and only the emailed code is a fake `VerificationPort`. Keep that
flow to the recording, including behaviour the code depends on (the phone box's reformatting, rows
that set a combobox only when clicked; the cookie banner is shown but doesn't cover the buttons),
and never loosen the test to get green.
`src/limits-e2e.test.ts` (#794 item 39) holds the same-company hold, the queue's daily cap and
the apply daily cap end to end on the worker's own activities; its browser is a stand-in
`FormDriver`, so the claim, the press record and the submitted move stay the gateway's own.
`src/hands-off-e2e.test.ts` (NS-418) runs Paul's hands-off flow on the same harness in a real
Chromium: filed from stored details, approved by the built-in "Your profile only" rule, sent,
pushed, confirmed by the company's email through the Google reads pass, and pushed again; and a
drafted answer that one approve of Paul's sends. Since NS-422 also with Claude's rewording bound:
while the built-in rule is on the tailor never asks it (`wiring.ts` binds rewording only with that
rule paused). Its Gmail is Google's REST answers for `gmail.googleapis.com` only, stubbed on the
global `fetch` for the pass and restored after; never widen that stub to other hosts, and keep the
token swap and the model's drafting and rewording calls the only other stand-ins.
Other domains' workflows arrive with their tickets.

Since NS-536 the relay, sweep, notify and submit pass activities (`relayPackageDecisions`,
`sweepStaleClaims`, `notifyHandoffs`, `submitApplication`) fail like the job pipeline's steps
(`scrubbed`, `activities/pipeline.ts`): any error that isn't an `ApplicationFailure` reaches
Temporal as a retryable `StepError` named by its class only, never its message (a database
error's message can quote its parameters). An `ApplicationFailure` passes through, so its message
must be fixed wording, and so does a `CancelledFailure` (a cancellation is never a failed step;
only Temporal's own, with its fixed reason: never build one from dynamic text or with a cause).
Since NS-541 so do the `record*Failure` dead-letter activities and `recordSubmissionEnding`; every
other activity's pass keeps only its error's class already (the Google writes pass's own letter
too, since NS-541). Wrap a new activity's errors the same way.

Rules:

- A pool's concurrency comes only from `loadPoolLimits` (`src/pools.ts`, NS-219) through
  `workerOptions`; a new queue gets its own setting and ceiling there.
- Workflow code is deterministic: no `Date.now()`, `Math.random()`, network, file or database
  access in workflows. Use Temporal APIs (`sleep`, `condition`, signals) and do I/O in activities.
- One task queue and worker deployment per domain (`sourcing`, `pipeline`, `apply-browser`,
  `inbox`, `outreach`, `calendar`, `profile`, `growth`, `llm`). Don't add work to another
  domain's queue.
- Human approvals are signals. Waits are durable timers. Never poll in a loop.
- Activities have start-to-close timeouts and retry policies. Long browser sessions heartbeat.
- Every state change emits a domain event (outbox) and carries the trace context.
- Application status moves only through the state machine in `docs/requirements/03-auto-apply.md`.
- Changing a running workflow's code needs versioning (`patched`), or in-flight workflows break.
- A workflow ending that leaves no `needs_human` item or feed line records a dead letter through
  an activity (never from workflow code), keyed so a retry stores one, and still fails visibly.
- Workflow inputs and activity arguments are kept in plain text in Temporal's history: pass ids
  and hashes, never personal data (NS-242). The submission's input is `candidateId`,
  `applicationId` and `packageSha256` only, and its activity loads the package from storage.
- A task on `apply-browser` never waits silently: the submit call has a start limit (NS-384), and
  a run whose task no pool picked up ends as `not_started` with one letter. Never let it ask again
  by itself: Paul may act on the letter (apply himself), and a later send would be a second one.
- A run counts only waits with no known end toward `MAX_WAITS` (NS-385, `COUNTED_REFUSALS`), and
  stops after `MAX_TOTAL_WAITS` of any kind. Paul's Try again on a submission letter starts the
  round again only through the starter's redrive (`readRedriveRounds`, `startRedrive`,
  `recordRedrive`): one run per letter, its own workflow id, the same three ids, signalled with the
  live approval, recorded once, and only for a recent press of Paul's own on the newest letter
  (`readRedriveRounds`' rules). Never redrive a `refused_*` or `not_approved_*` ending.
- A Temporal reset gives the run a new run id, so an ending already recorded files a second dead
  letter (`endingKey`): a visible duplicate, not handled.
- The worker connects only to a Temporal on this machine (`TEMPORAL_ADDRESS` is loopback only; no
  TLS), and the `apply-browser` pool runs only while sending applications is on: Paul's stored
  `apply_browser` from Settings → "What Northstar does for you", else `WORKER_APPLY_BROWSER=on`
  (default on since NS-398, Paul on #842; `off` in the file keeps it off), read every 30 s by `browserPool` (`src/browser-pool.ts`, NS-319 slice 2), which
  creates the pool's Worker while it is on and shuts it down while it is off. A failed read never
  starts it, and three failed reads in a row stop a running one (fail closed). Never start the pool some other way: off is how Paul keeps
  anything from being submitted. It also needs `WORKER_CHROMIUM_PATH`; without it the pool never
  starts. The Gate's checks and the `auto_apply` switch stay the immediate stop. A pool gets only
  its own activities (`workerActivities`).

NS-597 (ADR-0098): `WORKER_VISIBLE_CHECK_BROWSER` (`config.visibleCheckBrowser`, on or off,
default off) lets the gateway open a real window for a send on hosted Lever. Only the submit
path's `browserPorts` in `wiring.ts` passes `visibleCheck`; never the page read before approval
or `fill-only.ts`, which nothing else keeps headless.

NS-433: explicit preparation retries allow a closed pipeline ID to restart while sharing any
active run atomically. The scheduled starter still rejects duplicate IDs. Wake requires a fresh
enabled pipeline heartbeat before it reports immediate work.

NS-434: decision reads cycle through bounded pages using durable per-candidate UUID cursors.
A cursor records scheduling position, never successful delivery; wraparound revisits failed
sends and workflows started after an earlier pass. Undo and withdrawal precedence are read anew.

- The inbox pass imports LinkedIn job alerts through the existing Gmail guard
  (ADR-0063). Keep the alerts stop separate from the ordinary inbox cursor.
  Daily discovery only reorders indexed boards and retains all existing caps.
  No worker, timer or extension may initiate LinkedIn visits (ADR-0077, superseding
  ADR-0068).

## Batch application notifications and offer a personal cover letter (NS-427)

Schedule one application approval notification per hour. Keep Approve for a single item. Group submitted applications and checked receipts at the first pass from 19:00 in ALERT_TIME_ZONE or UTC. Include unchecked receipts in attention. Offer a letter in Activity after two distinct drafts and remember dismissal.

## Validate stored plans and report read failures consistently (NS-430)

Complete the setup audit by validating weekly growth plans, returning 503 for unavailable database reads and routing runtime settings through configuration loaders.

NS-459: `bin.ts fill-only` (`src/fill-only.ts`) runs the real pipeline steps then the gateway's
`fillOnlyApplication`. It refuses while a saved application rule exists, pauses
`agent:profile-send` for the run and restores it in a `finally`, binds the tailor with no
rewording, takes every application it created back out of the queue before resuming the rule
(never resume it over one left queued), and prints codes only (screenshots to `private/fill-only/`). Since NS-461 a prepare stop at
`not_a_form` prints the read's checked reason (`readStop`) as its cause, and since NS-463 a stop
for Paul prints the saved answers it waits on by key and how many questions the application page
offers (`questionsCause`): keys and a count only, never a label. Since NS-487 it also counts the
required fields the page lists but can't offer by reason code (`unavailable:no_option=1`; a
non-code prints `other`), and a failed read of the cause prints `read_failed:<error class>` (`stopCause`).

NS-602: the send path's `browserPorts` binds `onLive` to `pushLiveCheck` (`src/live-check-push.ts`,
ports `dbLiveCheckPushPorts` in `notify-ports.ts`, only with VAPID settings): asked switch and
browsers first, claimed once per submission (`claimLiveCheckNotification`), sent through the
notifier's sender, recorded once; its outcome is a code on its `push.live_check` span and it never
throws into the check. A stale `live_check` claim is the notifier's letter on `apply_submission:<id>`.
Never bind `onLive` on the page read or `fill-only`. A submission that stops at a person's check
(`wakesNotifier`) signals the notifier (`notifyWakeSignal`, `notify-wake.ts`, behind
`SUBMISSION_WAKE_PATCH`), whose wait is a `condition` on that signal behind `NOTIFY_WAKE_PATCH`; a
wake only runs the same pass sooner, and its claims keep it at most once.
Since NS-602 slice 2 `wakesNotifier` covers every reason a card opens for (`WAKE_REASONS`, a copy
of `HANDOFF_REASONS` held by a test), never `status_conflict`. A wake only runs the pass sooner.

NS-604 (ADR-0101, Proposed): the notifier holds a pressed may-have-gone handoff
(`no_confirmation`/`driver_error`/`outcome_unknown`) back from the push for
`WORKER_RECEIPT_CONFIRM_MINUTES` (`config.receiptConfirmMinutes`, default 120, capped at
`ENDING_PUSH_WINDOW_HOURS`) after its latest press, so the NS-427 read-only reconciliation can
clear it to `submitted` first; at the deadline it escalates. `dbNotifyPorts` passes the window to
`readHandoffsToNotify`/`claimHandoffNotification`. The card stays visible in the Queue; only the
push waits. No new workflow, scope or status (Design A). A network 2xx never advances status (NS-436).
