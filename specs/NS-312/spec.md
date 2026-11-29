# NS-312: Fix the walkthrough's Health, Pipeline and Jobs problems

Status: in review
Requirements: UX-013, UX-020; issue #544, parent #493
Rules that apply: `.claude/rules/web.md` (plain words, one main action per page)

## Why
The beta walkthrough audit (the real API on PGlite) found five places where a first-time user who
isn't technical would stop and wonder what something means:
- switches for features that don't exist;
- a label that contradicts its own sentence;
- status pills that look like code;
- a garbled metrics sentence;
- a job score with no reason.

## Behavior
1. **Status, "Pause or resume" and the status list** never show a switch whose feature isn't built
   (`outreach_send`, `inbox_auto_label`, `gmail_labels`), even one switched before
   (`NOT_BUILT`, `isBuilt` in `src/system.ts`).
2. **Status labels** (`labelOf`, `src/health.ts`):
   - a paused switch: Paused;
   - a board Northstar gave up on: Stopped;
   - a background process that is down: Not running;
   - an outside service that is down: Not answering;
   - anything else still being retried: Having trouble.
3. **Pipeline:**
   - Status words are in sentence case ("Found", "Awaiting you") and show in the body font
     (`.status-word`).
   - The detail page shows the job title, then the status with one plain next-step sentence
     (`nextStep`). A turned-down application points to Prepare it again.
4. **Pipeline metrics:**
   - A funnel step reads as one sentence (`stepText`): "40% of the step before (8 of 20; 22–61%)",
     "2 of 5 from the step before, too few yet for a percentage", or "None at the step before
     yet".
   - A group with too few reads "3 of 5, too few yet for a percentage".
   - "Not scored" becomes "No match score".
5. **Jobs** (`scoreBlock`, `fitWords`, `scoreHelp` in `src/jobs.ts`, from `GET /setup`):
   - A job with no score reads "No match score: add your resume" when there is no resume, "No
     match score: say what jobs you want" when there are no search preferences (scoring stops
     before it starts without them), else "Scoring soon".
   - When something blocks scoring and some job has no score, the intro has one link saying what
     to add (`/settings/resume` or `/settings/jobs`).
   - An unreadable `/setup` blocks nothing, so the page never asks for something already added.
   - The Pipeline table's "No score yet" becomes "No match score", like the metrics group.
6. Docs: `.claude/rules/web.md` and AGENTS.md use the new words ("Closed", "too few yet for a
   percentage").

## Acceptance criteria
- [x] Unbuilt switches appear in neither list (tests in `system.test.ts`, `health.test.ts`).
- [x] No retried part is labelled Stopped (`labelOf` tests).
- [x] Every status word starts with a capital letter. `nextStep` has one case per status, with
  no default, so the compiler catches a missing one. Its sentences stay true whether or not
  Paul already approved, and whether or not preparing is running.
- [x] `stepText` and `rateText` give whole sentences. A step with nothing before it never reads
  "0 of 0".
- [x] Jobs explains a missing score in all three cases (`fitWords`, `scoreBlock`, `scoreHelp` tests).
- [x] Plain-words, page-actions, shell and phone tests pass. Assertions change only one-for-one
  with the wording.

## Failure modes
`GET /setup` failing on the Jobs page reads as "Scoring soon", never as a request to add something.

## Observability
None: no new action or call.

## Out of scope
- `packages/domain/src/feed.ts` (NS-310, NS-311).
- Today, the Queue and `AppShell` (agent 3). Their `.status-label` pills keep the monospace font.
- Any API or database change.

## Open questions
None.
