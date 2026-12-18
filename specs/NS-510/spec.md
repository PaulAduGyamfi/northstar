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

## Slice 2 (next PR): the Gmail backfill

- Runs `runBackfill` with an access token from the stored read-only Google grant
  (`googleReadAccess`), never a consent from the browser and no new scope, behind the
  `google_reads` and `agent:mail-classify` switches, the `google`, `gmail` and `anthropic`
  breakers and the spend cap.
- Shows an estimate first (messages to read, model calls and cost, from a listing that stores
  nothing), and starts only on Paul's click. Progress and the result are counts only.

## Not in scope

Showing the funnel report itself (#1283, agent 9). No migration.

## Done when

Slice 1: a good CSV is stored through `setManualRows`; a bad one stores nothing and is explained by
line and column; nothing from the file is echoed; tests cover each. Slice 2: as above.
