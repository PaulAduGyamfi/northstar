# History: packages/db

Moved word for word from AGENTS.md by NS-471. This is what each ticket built, in the
order it was written. The rules agents follow are in AGENTS.md; where this file and
AGENTS.md disagree, AGENTS.md and the code win.

- `packages/db/` (NS-105): Drizzle schema, committed migrations (`migrations/`), the one write
  path for status changes (`transitionApplication`: status + event in one transaction) and
  `readEventsAfter`. `domain_event` is append-only (ADR-0012). Tests run on in-process PGlite.
  Since NS-212 the apps connect as `northstar_app` (migration 0065: owns nothing, no login until
  Paul gives it a password, no temporary tables; on tables a `*_reject_change` trigger guards only
  SELECT, INSERT and UPDATE on one column so `FOR UPDATE` locks work, which the trigger still
  refuses; never TRUNCATE), and `db:migrate` runs as the owner from `DATABASE_MIGRATION_URL`
  (`loadMigrationConfig`, read only by `src/migrate.ts`). Since NS-235 the owner's credentials
  (`DATABASE_MIGRATION_URL`, `POSTGRES_PASSWORD`) stay in the root `.env` for compose and
  `db:migrate`; the apps load `.env.app`, and `loadDbConfig` (every app's way in) refuses to start
  while either is in their environment, naming it, never its value.
  Since NS-295 also `readMigrationState` (`migration-state.ts`): how many migrations the database
  has applied, through migration 0118's `northstar_applied_migrations()` (SECURITY DEFINER, a pinned
  search path, the count only, `EXECUTE` for `northstar_app` alone), against the committed journal;
  a database without the function is waiting for updates (`updatesWaiting`).
  Since NS-297 also `readSetupFacts` (`setup-read.ts`, read-only): the first-run checklist's seven
  (since NS-320 slice 4 eight, with `googleWorking`) yes-or-no answers (a resume import, contact details, both `REQUIRED_FACTUAL_FIELDS`
  (`work_authorization`, `needs_sponsorship`), preferences naming a title, a watched board, a live
  push subscription, the `pipeline` pool's heartbeat within `WORKER_STALE_SECONDS`, and a stored
  Google grant that isn't broken), never a
  value, id or count. The API's `GET /setup` (session only, `apps/api/src/setup.ts`) serves them,
  and `todaySetup` (`apps/web/src/setup.ts`) groups what's left through `setupChecklist` and
  `optionalSteps`. Activity shows "Get started" under "Setup & automation" when either list
  has items (NS-296 slice 1). A failed read shows an explanation and Try again while the rest
  of Activity remains available. "How Northstar is running" shows the operating mode.
  Since NS-377 the checklist isn't complete while nothing can go out: `readSetupFacts` also says
  whether checking for new jobs, preparing and sending are on (the value in effect, with the
  settings file's starting values passed as `SetupEnvText`), whether the browser pool beats ready,
  whether `auto_apply` is paused and whether any company has a web address, and `GET /setup` adds
  `claudeKey` (`isRealKey`, a yes or no only). Each missing one is a step: the switches go to
  "What Northstar does for you", a pause and the browser to Status, and (until the first-run pass
  below) an address to Account and the key to "Turning things on" and `pnpm beta:check`; the browser
  step shows only once sending is on and Northstar runs. Neither the pause Paul chose nor the
  browser step takes Activity's main button (`mainSetup`): the browser keeps NS-360's "Set up
  sending". `googleWorking` keeps its meaning: connecting Google stays optional.
  Since the first-run pass of 2026-12-10 (Paul: "There shouldn't be anything for me to do besides
  login and test it out") "Get started" asks only for what the app can't know, each one tap away,
  and never shows a command: the Claude key (a note that `pnpm start` asks for it), the resume,
  contact details, the postal address (`readSetupFacts`' `address`, a card anchored `#address` on
  `/settings/contact`), both factual answers and job titles; the switches, a pause, the browser
  and a stopped Northstar (linking to Status) show only when something is off. A company's web
  address is no longer a step, and a watched board is one only when there is nowhere to find jobs
  (`companySource`: finding new companies off by its setting or `source:discovery`, and no watch).
  Connecting Gmail and Calendar (`googleConnected`) and notifications (only once their keys exist)
  are optional steps (`optionalSteps`) that never take the main button. The resume upload answers
  `503 no_key` before reading anything when no real Claude key is set (`hasClaudeKey`), and the
  page says so (`NO_KEY`).
  Since NS-188 also application origin (INB-007), stored in events: `createApplication`
  (`origin-write.ts`) writes the row and `application.created` with `startedBy` in one
  transaction; a move to `submitted` must carry `submittedVia` (`auto` or `approved` from the
  Apply Gateway by the Gate's `decidedBy`, `handoff` from "I submitted it"), stored in that
  move's event. `readOrigin` and `readCreditReport` (INB-010: submitted, in process and offer
  per origin bucket). Since NS-248 item 2 also `readInboxCreditReport`: per origin bucket, how many
  applications reached replied (a classified linked message other than a confirmation), screen
  (a `screen` stage signal) and interview (`technical` or `onsite`), from stored
  `mail_classification`; review results, queued and dismissed mail count nowhere. Counts only, no
  caller yet. Nothing calls `createApplication` yet.
