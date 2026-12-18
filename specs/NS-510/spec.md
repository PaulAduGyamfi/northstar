# NS-510: Import a tracker CSV and backfill Gmail from the app

Parent: #1257. Issue: #1284. Requirements: DX-001 (Gmail backfill), DX-002 (tracker import).

## Why

Today Paul can only bring his history in from a terminal: `funnel import <file.csv>` for his own
tracker and `funnel backfill` for nine months of job mail. Both belong on the metrics page, so the
search report has his whole history without a command.

## Slice 1 (this PR): the tracker import

- `packages/funnel`: `parseTrackerProblems` gives each problem `funnel import` finds a fixed code,
  one of the tracker's own column names (never the file's header text) and, for an unknown column,
  its place. `parseTracker` keeps its old shape for the command line.
- `apps/api`: `GET /pipeline/tracker` (the current import's row count and the values each listed
  column may hold, from `funnelSchema`) and `POST /pipeline/tracker` (`{ fileName, text }`, session
  only, a `.csv` name, at most a million characters). A file with any bad row stores nothing; the
  answer lists at most 50 problems by line, code, column and place, and counts the rest. A good
  file goes through `setManualRows`, `funnel import`'s own write path, under the file's SHA-256,
  so the same file again changes nothing. Never the file's name, a value or a header in an answer
  or span.
- `apps/web`: "Add your own tracker", its own section on `/pipeline/metrics`
  (`tracker-section.tsx`, `tracker-form.tsx`, words in `src/tracker-import.ts`), shown whether
  or not the page has numbers yet. It checks the file's name and size, sends its text once, words
  every answer, and reads the count back from the API.

## Slice 2 (second PR): the Gmail backfill

- `packages/funnel`: `runBackfill` takes an optional `approve` hook, asked once the estimate is
  known (job emails, how many the rules sort, how many need the model, the rough cost) and before
  any job email is classified, stored or sent to the model; false stops the run there and stores
  nothing (emails sorted from headers alone are saved only after the go-ahead; the command, which
  passes no hook, now saves them after its header scan instead of one by one, as safe to repeat).
  A scan that finds no job email asks nothing. `backfillStop` names why a run stopped from the
  error's class only: held back, Google refusing the read, Gmail or Claude not answering. `runBackfillWith` is `funnel backfill`'s run with a token
  its caller holds (like `runInboxWith`), and `pausableGmail` holds each Gmail read back while
  `google_reads` is paused, as the worker's reads do.
- `apps/api` (`backfill.ts`): one run at a time, held in memory like a resume import.
  `POST /pipeline/backfill/check` (session only) starts a run once reading is set up, a Claude key
  is set and Gmail is connected and working (else `409` with the missing step); the run stops at
  the estimate. `POST /pipeline/backfill/start` lets it go on, `/cancel` lets it go unstarted, and
  an estimate nobody answers in 10 minutes expires unstarted. `GET /pipeline/backfill` gives the
  phase, estimate, counts and a stop code. bin.ts swaps the stored read grant for a token through
  `googleReadAccess` (behind `google_reads` and the `google` breaker) for that run only, and runs
  it behind the `gmail` breaker, `agent:mail-classify`, the `anthropic` breaker and the spend cap.
  A pause of Gmail reads reads as paused, never as a connection to check. Nine months back, at
  most 500 model calls a run, as the command. A run Paul started records `funnel.backfilled` with
  counts, as the command does; a check he let go stored nothing and records nothing.
- `apps/web`: "Read your past job emails" on `/pipeline/metrics` (`backfill-section.tsx`,
  `backfill-form.tsx`, words in `src/backfill.ts`): Check, then Start or Not now, every state in
  words, polling while it counts or sorts.

## Not in scope

Showing the funnel report itself (#1283, agent 9). No migration.

## Done when

Slice 1: a good CSV is stored through `setManualRows`; a bad one stores nothing and is explained by
line and column; nothing from the file is echoed; tests cover each. Slice 2: as above.
