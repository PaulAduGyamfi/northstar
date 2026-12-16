# NS-431: the first hour never shows a fake step, and every page counts the same

Status: in review
Requirements: UX-013, UX-020, UX-043 (12-ui-ux), APPLY-006 (03-auto-apply), OBS-002
Rules that apply: ADR-0016 (autonomous lane), ADR-0045, `.claude/rules/web.md`, `.claude/rules/tests.md`
Issue: #1023 (Parent: #794), from the first-hour audit of 2026-12-10.

## Why
A new user's first hour showed things that weren't true. A queued job read "Tailoring your
resume" while Northstar wasn't running, "Finish it yourself" blamed a person-check for every stop,
the pages counted the same applications differently, the queue buttons left stale lines, and
Applications scrolled sideways on a phone.

## Behavior
1. **No fake step.** The API's `preparing` is true only while the job pipeline setting is on and
   the `pipeline` pool's heartbeat is fresh (`WORKER_STALE_SECONDS`, the rule `readSetupFacts`'
   `running` uses). A queued application with the setting on but no fresh heartbeat has a new
   step, `not_running` ("Waits until Northstar is running"); with the setting off it stays
   `not_started`. A heartbeat that can't be read gives no step, never a guess.
2. **"Finish it yourself" says why.** `handsIntro` words its intro from the cards' kinds
   (`HandoffKind`): one sentence per kind when all cards share it, a general one when they don't,
   and whenever any card may have gone out (`maybe_sent` or `checkSubmission`) it says to check
   first. Only `person_check` says "a check only you can pass". The `your_hands` step's sentence
   no longer names a check. `handoff-recovery.test.ts` covers every stop reason.
3. **One count.** `segmentOf` (Activity) is the one bucket function. The chips already use it; the
   Live view's "needs" tone, its line under the count, the Queue view and Status's line now do
   too. `awaiting_approval` is in Needs you everywhere. The Queue view lists In queue first, then
   every Needs you application (a job-site stop last, with no Star or Remove), each under a
   heading with its count, so each heading matches its chip (In queue while nothing is sending).
4. **Queue actions keep their state.** After a good reply Star shows as starred at once (button
   and pill), a removed row leaves the Queue view at once with one removal line and "Put it
   back", and Put it back replaces the removal line and brings the row back. On a single page the
   removal line is replaced by Put it back's answer.
5. **No sideways scroll.** The Applications header wraps instead of pushing the view switch past
   the edge at 390 and 320 px.

## Acceptance criteria
- [ ] `progressOf` gives `not_running` for a queued application while preparing is on and the
      pipeline isn't running; `pipeline.test.ts` covers on, off, not running and unreadable.
- [ ] `handsIntro` names a person-check only for `person_check`, and says "may have gone out"
      whenever a card may have; tested per stop reason in `handoff-recovery.test.ts`.
- [ ] Live's needs count, the Queue view's headings and Status's line agree with the chips on one
      list (`applications.test.ts`, `status-elsewhere.test.ts`).
- [ ] Queue actions: state after Star, Remove and Put it back (the state rules as plain-function
      tests, `withLocalChanges` and `afterPutBack`; the app has no DOM test library, so the
      clicks are checked in a real Chromium by hand, output in the PR).
- [ ] The header row wraps (`phone.test.tsx`), and a real Chromium shows `scrollWidth` equal to the
      viewport at 390 and 320 (manual, output in the PR; see Open questions).
- [ ] `/verify` green in `apps/api` and `apps/web`.

## Failure modes
- Heartbeat read fails: `preparing` is null and the step is left out (as an unreadable setting is).
- A poll that lands with older data after a Star or Remove: the local state yields to the next
  list the server sends.

## Observability
No new events or spans: reads and wording only.

## Out of scope
Agent 9's wording and trust polish (#1024): Account's "Sending applications", the results card's
next step, the handoff card's button count, duplicate feed lines and the fit score with unknowns.

## Open questions
- A real-browser scrollWidth test for the web app needs `playwright-core` in `apps/web` and a
  served build, which is a dependency and harness change. This ticket checks the layout in jsdom
  and verifies in a real Chromium by hand; recorded as a decision in the PR.

## Issue #1023 follow-up

Verify that Live, Queue and List stay within 320, 390 and 1280 pixel viewports, including the full segmented control. Use the actual view with compiled CSS in an offline browser.

### Plan and verification

Declare playwright-core and postcss as test dependencies at versions already in use. Use the Chromium installation shared with gateway tests.

Offline browser and Applications view tests. This completes the missing browser regression coverage following #1031.

Exercise the actual queue controls in Chromium with esbuild, checking Star, cancel, Remove and Put it back and the exact offline requests.
