# NS-377: Today's checklist isn't complete while nothing can be applied

Issue: #798 (agent-filed, Parent: #794, robustness audit item 26). Requirements: UX-001 (first
run), APPLY-001. Rules: ADR-0035 (feature settings), ADR-0018 (session only).

## Problem

Today's "Get started" checklist can say everything is set up while nothing will ever go out. It
doesn't check any of these:

- **Settings that are off by default:** the board poll, the job pipeline and sending.
- **The sending browser:** the worker's `WORKER_CHROMIUM_PATH`.
- **The `auto_apply` pause.**
- **Two other things the issue lists:** the Claude key and company web addresses.

## Change

1. **`readSetupFacts`** (`packages/db`, read-only) gains six yes-or-no facts. Nothing else leaves
   the read: never a value, id or count.

   | Fact | True when |
   |---|---|
   | `findingJobs` | `board_poll` is on |
   | `preparing` | `job_pipeline` is on |
   | `sending` | `apply_browser` is on |
   | `browserReady` | the `apply-browser` pool beat within `WORKER_STALE_SECONDS`, is turned on, and has no readiness problem (no Chromium named, a headless shell, a failed start, an unreadable setting) |
   | `sendingUnpaused` | the `auto_apply` switch is on |
   | `companyDomains` | a company has a live web address Paul entered |

   For the three settings, "on" means the value in effect (`effectiveFeature`). That is Paul's
   setting in the app, else the starting value from the settings file the caller passes
   (`SetupEnvText`, from `featureEnvText`; names and on/off text only).
2. **`GET /setup`** (`apps/api/src/setup.ts`) answers those facts plus `claudeKey`. `claudeKey` is
   whether `ANTHROPIC_API_KEY` is set and isn't the placeholder (`isRealKey`). The API reads it in
   `bin.ts` and only the yes or no leaves. The schema stays `strict`, field by field.
3. **`setupChecklist`** (`apps/web/src/setup.ts`) adds seven items, each with one next step in
   plain words:
   - a company's web address goes to Settings → Company web addresses;
   - the three switches go to Settings → What Northstar does for you;
   - a pause and the browser go to Status;
   - the Claude key is a settings-file value. It points to "Turning things on" in the setup guide
     (`inGuide`), and to `pnpm beta:check`, which names what's missing.

   The browser step shows only once sending is on and Northstar runs: before that, the steps
   before it come first, and a pool that isn't running can't report its readiness.

   From the review:
   - **Order.** A company's web address comes after the steps that save jobs. Only a company with
     a saved job can take one, and the step says so.
   - **The browser step goes to Status.** Status names the cause (no Chrome named, a headless
     shell, a failed start, an unreadable setting) and its fix. The settings file covers only the
     first two.
4. **Today's main button** (`mainSetup`) never counts the `auto_apply` pause or the browser step.
   - The runbook tells Paul to keep sending paused until he has watched it work. While it is
     paused, the button still says what waits for him, not "Finish setting up".
   - The browser keeps NS-360's own "Set up sending" button.
   - Both still show in the checklist.
5. **`isRealKey`** uses `pnpm beta:check`'s rule: the value is trimmed, and any value containing
   `change-me` counts as not set.

No migration.

## Out of scope

- **Google.** `googleWorking` keeps its meaning: false only when a connected sign-in broke.
  Connecting Gmail and Calendar stays Paul's choice (NS-320, ADR-0040), and sending an
  application never needs it.
- **`pnpm beta:check`.** It already reports these from its own facts. Making it share
  `readSetupFacts` is the earlier noted follow-up.

## Tests

- **db** (`setup-read.test.ts`): a new candidate has none set, and everything set reads as set.
  Also tested: the settings file's starting value is used, Paul's app setting wins, the browser
  isn't ready while the worker reports no Chromium or its pool is off, `auto_apply` paused, and a
  removed web address doesn't count.
- **api** (`setup.test.ts`): the answer carries `claudeKey` and nothing else. `isRealKey` refuses
  an unset, blank or placeholder key.
- **web** (`setup.test.ts`):
  - the checklist isn't complete while any one of the facts is false;
  - the browser step appears only once sending is on and Northstar runs;
  - each step's link is right.

  The plain-words and setup-guide tests hold the new words.
