# NS-378: beta:check marks sending, pipeline, push and a missing browser file as to set up

Issue: #799 (agent-filed, Parent: #794, robustness audit item 27). Requirements: UX-001 (first
run), APPLY-001, RES-013. Rules: ADR-0035 (feature settings), ADR-0032 (web push).

## Problem

`pnpm beta:check` (`apps/worker/src/check/`) reads as clean while nothing can go out:

- **Off switches show as info.** Checking for new jobs, the job pipeline and sending appear only
  as plain lines when off, never as something to set up.
- **No Chromium named shows as info.** With sending on, a missing `WORKER_CHROMIUM_PATH` is also
  only a plain line.
- **The browser path is never opened.** It is checked as text only, so a wrong path reads as fine
  until every submission fails its 5 tries.
- **Any one answer passes.** The factual answers pass with any single setting.
- **Notifications aren't checked.** Neither the `PUSH_VAPID_*` pair nor a browser that gets
  notifications is looked at.

## Change

**Each of these is now a `todo` (○) while missing, and `ok` once set:**
- Checking for new jobs off.
- Preparing applications off.
- Sending off. Its fix also names `WORKER_CHROMIUM_PATH` when no path is set.
- Sending on with no Chromium named.

Answer drafts stay an info line, since they are optional.

**The browser file.** A new port, `browserRuns(path)`, says whether a file is at
`WORKER_CHROMIUM_PATH` and this user may run it (`stat().isFile()`, then `access(X_OK)`).
- It never runs the file.
- The path goes no further than the call, so it is never printed.
- A file that isn't there or can't be run is a `todo`, whether sending is on or off.

**Factual answers.** `readDatabaseFacts` now reads `requiredAnswers`: both
`REQUIRED_FACTUAL_FIELDS`, the same rule Today's checklist uses (NS-297). The line counts as done
only then.

**Notifications.**
- **No key pair.** The worker's config has no `PUSH_VAPID_*` pair → a `todo` to make the pair as
  `.env.example` shows.
- **Pair set, no subscription.** Otherwise, no live push subscription
  (`readLivePushSubscriptions`) → a `todo` to turn notifications on in a browser.

**When the database couldn't be read.**
- The switches and notifications go unjudged. Paul's app settings are unknown, so one info line
  says they weren't checked.
- The browser file is still judged, since it needs no database.

Nothing prints a value, key or path, and the command still fails only on what Northstar can't start
without. No migration.

## Tests

- **`check.test.ts`:**
  - a finished setup is clean, with no ○;
  - each item on its own is exactly one ○: each of the three switches off, sending with no
    Chromium, a browser file that isn't there or can't be run, only one of the two answers, no key
    pair, no subscription;
  - the path and the VAPID keys are never printed.
- **`run.test.ts`:**
  - `readDatabaseFacts` reads the two answers and a subscription;
  - on a temp folder, `browserRuns` accepts a runnable file and refuses a missing file, a folder and
    a file that may not be run.
