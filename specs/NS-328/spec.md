# NS-328: So simple a 13-year-old and an 80-year-old can use it

Parent: #493 (beta launch). Issue: #574. Requirements: UX-019 (contrast), the UI direction in
`docs/requirements/12-ui-ux.md`, and Paul's standard on #574.

## Why

Paul (2026-12-02): the UI isn't friendly. It should be so simple that a 13-year-old and an
80-year-old who aren't technical can both use it. No text that looks like a stack trace or a log,
and everyday English throughout.

## The standard (from #574)

- **Reading:** every sentence on screen reads at about a 6th-grade level.
- **No log-like text:** no monospace, no raw times, no stacked event lines.
- **Size:** body text at least 18px, tap targets at least 48px, AA contrast at minimum and AAA for
  body text.
- **Focus:** each screen does one thing, with one big verb button.
- **No dead ends:** every error and every empty screen says the next step.

## Slices (one PR each; numbered as on #574, built in the order 1, 3, 2, 4, 5)

1. **Enforce it in tests (this PR).**
   - `apps/web/src/readability.ts`: plain code, no dependency. A sentence of 4 or more words
     fails when it has more than 20 words, or a word of 4 or more syllables that isn't on a short
     everyday list (`EVERYDAY`: application, notification, interview…). A sentence of 8 or more
     words also fails above Flesch-Kincaid grade 8; shorter ones aren't graded, because one long
     word swings the grade by several points.
   - `plain-words.test.ts` runs it over every visible string in `app/` and `src/`, and over the
     feed and health lines shown from `packages/domain`.
   - The test also fails on any monospace font used on a screen, and on a raw ISO date or time
     in visible text.
   - Every sentence that fails today is rewritten here, so no list of known failures is needed.
2. **Feed and timelines:** grouped, friendly cards by day, with details behind a tap, never log
   lines.
3. **Type and size tokens:** an 18px body, larger headings, 48px tap targets, held by a test on
   `globals.css`. Buttons, fields, folded sections, show-more summaries, menu items and nav tabs
   are covered; a link standing alone as an action is part of slice 4's screen-by-screen pass.
   200% zoom is checked on screenshots only: at 200% a 1280px window is 640 CSS pixels, the phone
   layout.
4a. **Paul's three decisions (2026-12-02, after slice 5):** the main button is calm blue (`--action`,
   7:1 or more in both themes, ADR-0038); the tabs are Today, To approve, Jobs, My applications and
   Inbox, with Grow first under More; "Pipeline" is never a word on screen (the route stays
   `/pipeline`; `BANNED` holds it). Six tabs fit a 320px phone. Each is held by a test.
4b. **Today and Status:** Today has one main button (`todayMain`: "Finish setting up", else "Finish
   N applications yourself", else "Review N waiting for your OK", else "Find jobs") and, when
   something needs a look, says how many with a link to Status: Status's own count (`needs`, paused
   switches left out) plus the items stuck under "Needs your attention". Status's buttons say what
   they do (Try again, Stop trying, I'll do it myself), each stuck item is one sentence ("It stopped
   after 3 tries: …") with its time in words and its day when not today, worked out in the browser.
4c. **No dead ends:** every part of a page that couldn't be read says so with "Nothing is lost."
   (or what didn't happen, such as "Nothing has been decided.") and a Try again button
   (`Unreadable`, `TryAgain`); the "can't reach Northstar" line gets Try again too. A missing
   application still says it doesn't exist.
   Today's setup card gets Try again too. Today's own counts ("can't be read right now" in a
   list) keep their word for now; a later 4x slice gives them a way out.
4d. **Today as a dashboard (Paul's references, 2026-12-02):** a greeting by the browser's own hour,
   the "Up next" card holding the one main button with a sentence saying why (`upNextLine`), three
   number tiles (waiting for your OK, needs your hands, applications sent: `todayTiles`; one that can't be read says
   so; no reply tile until something records replies, #224), setup while it isn't done, this week's interviews as schedule rows (`ThisWeek`, worked out in the browser), then the
   activity; the account sits beside them from 960px. Nothing unbuilt (no "Ask" box).
4. **Screen-by-screen pass:** every word on every screen read as an 80-year-old would hear it.
4e. **The pass on today's main (2026-12-03):** every page, the profile pages from #570 (Your skills
   and projects, Work since your last job, Your past jobs, Your one-line summary, How you write)
   included, screenshotted at 390 and 1280 on a stub API with synthetic data. A reviewer reads each
   one as an 80-year-old would and lists what fails the standard; each finding is fixed, or listed in
   the PR when it needs Paul. Then slice 5 runs again on the result.
   What it changed: no page scrolls sideways at 390 or 320 (a dropdown, file picker or field never
   grows past its column, and list rows' parts may shrink: Your resume, Send applications for me,
   the Inbox's Link, Fresh-job alerts); hours, minutes and dates in words ("3 hours", "Nov 23,
   2026"); the fit score "out of 100"; no "settings file"; a form drawn once per item has no main
   button, and Save is the main one where it is the page's action (`page-actions.test.ts`); and each
   thing an application needs links to the page that fixes it (`needsLinks`).
4f. **Status words (Paul's answer on #656, 2026-12-03):** "Queued" becomes "Getting ready",
   "Awaiting you" "Waiting for your OK" and "Submitting" "Sending now", in `STATUS_WORDS`, the
   feed's move line, `tokens.md` and UX-020 (`docs/requirements/12-ui-ux.md`).
4g. **Grades and keys (Paul's answers on #656, 2026-12-03):** a recruiter grade says what its
   letter means ("Good fit (B)", `letterWords`), "floor" reads "lowest", Paul's own grade and the
   picker show the meaning too, and "Regrade" is "Change my grade". The Queue's key hint reads
   "Keys you can press: …" and is hidden on a small screen that can't hover (a phone), never on a
   zoomed-in computer.
4h. **Time zone as a place (Paul's answer on #656, 2026-12-03):** Fresh-job alerts' time zone is a
   dropdown of places ("Chicago, United States", `ZONE_PLACES`, `zoneChoices`) instead of a code to
   type, and the setting reads as a place (`zoneWords`); a zone not on the list keeps its city's
   name. The API's check is unchanged.
4j. **Activity without job-site names (Paul's answer on #656, 2026-12-03):** feed lines, the
   handoff notification and the pre-fill line never name the site's software ("Read a Greenhouse
   board" becomes "Checked a company's job list: 2 new of 14 jobs"; "a Greenhouse form" becomes "the
   company's job site"; "Verified email for Acme (Workday)" becomes "Verified email for Acme").
   Health and safety-switch lines keep the part's name. Lines stored before this keep their words
   (events are append-only). A board event holds no
   company name (`packages/db` rule), so naming "Example Corp" needs the watch to know its company:
   a follow-up.
5. **Persona walkthrough:** a reviewer plays a 13-year-old and an 80-year-old over screenshots of
   five tasks; fix where they get stuck.
4k. **The pass on the NS-366 redesign (2026-12-09, agent 7, branch `ns-328-redesign`):** NS-366
   (#746, merged in #757) replaced Today's dashboard with Activity and added the three-tab dock,
   Applications' Live and List views, the peek drawer and the Account page. This slice holds those
   screens to #574's standard:
   - Readability, plain words and no dead ends. The tests already run over every string; this
     slice reads what they can't: labels made of a count and a word, icon-only marks, and what
     each empty or unreadable state offers next.
   - A fresh persona walkthrough (slice 5 again) on 390 and 1280 screenshots of the redesigned
     screens, on the stand-in API's made-up data. Maya, 13, and Walter, 80, try five tasks: see
     what's new, find out what needs them, answer a question in the peek drawer, check how one
     application is going, and change what Northstar sends for them. Each finding is fixed here,
     or listed for Paul when it needs his call.
   - Size: Paul's own scale (2026-12-09: a 15px body and 44px taps, "let's not have stuff look
     jumbo") replaces this issue's 18px and 48px; `src/shell.test.tsx` holds it.
   - If nothing fails, the PR says so, and #574 can close.
   What it changed (findings on #574, 2026-12-09): the drawer has Close at the top as well as the
   bottom; a sent or interviewing application's drawer says what comes next (`nextAfterSent`);
   the typed-answer button reads "Save my answer"; "Your activity can't be read" no longer sits
   over "Nothing has happened yet" (`LiveFeed`'s `readable`); Status's unreadable note names the
   guide's "When something gets stuck" (`inGuide("stuck")`) in place of "Restarting usually fixes
   this"; the empty To approve page and "Needs your attention" say Activity, not Today; Activity's
   link reads "See how Northstar is running"; Applications' review link says its whole label; a
   row's second line wraps to two lines instead of being cut off (Account's descriptions).
   Left for Paul (wording or order he approved): items 2, 3, 8, 9 and 11, and the feed line "The
   application package needs you: N items", stored by `packages/db` when written.
4l. **The leftovers, as Paul approved them (2026-12-09, relayed by the orchestrator: "Recommended"),
   agent 7, branch `ns-328-leftovers`.** No migration.
   - Item 2: Activity's main button names To approve's items ("Review 5 items in To approve"), and
     the switch sits under a visible "Your applications", so "Needs you 2" reads as applications.
   - Item 3: Up next is first on Activity.
   - Item 8: Account has one "Sending applications" row with both limits, each saying what it
     counts, ending "Open it to turn it off." on the page whose Turn off stops it; the preset
     "Assisted apply" is "I approve each one", and preset names are quoted inside sentences.
   - Item 9: the quick-items card's Approve says why it waits ("Show the answer first"), its turn
     down reads "Turn down all 3" with no "…", an answer's row keeps only "Show the answer", and
     every reason box says "Nothing is deleted. Northstar just won't go ahead with it."
   - Item 11: "Needs your hands" is "Finish it yourself" everywhere it shows: the Activity card,
     the status word, the step, the push title (`pushWords` and `sw.js`) and the activity lines.
   - The feed line: new `package.needs_human` events say "Northstar needs 3 things from you to
     finish this application". "Things", not "answers": a stop also counts files, contact details
     and other needs. Old events keep their stored words.
4m. **The walkthrough's last items (2026-12-10, agent 3, branch `ns-328-polish`).** No migration.
   What #777 and #786 left from the 4k list: items 1, 5, 12–18 and 23. Each is checked against
   main first, then fixed or reported as already done.
   - Item 1: judge a new user's first screens with a fresh-user stand-in (no resume, contact,
     answers, preferences or rule; `/setup` says nothing is done). The stand-in is a scratch tool
     for screenshots, never committed.
   - Item 5: the drawer's open questions are numbered ("Question 1 of 2").
   - Item 12: "Couldn't check notifications" shows only when a check actually failed.
   - Item 13: a Live mark shows words, not a bare letter, and the "working on now" count matches
     the marks.
   - Item 14: a fit score reads as a match in words ("Good match"), the number optional.
   - Item 15: the "Live" chip says what it means.
   - Item 16: the queue's key hint shows only where a keyboard is likely (a fine pointer).
   - Item 17: the dock's health dot has words for screen readers and on hover, and its color is
     never the only sign.
   - Item 18: the top-right person icon is labelled, or removed where it repeats Account.
   - Item 23: "Show the step" says what it shows, once.
   Wording that changes something Paul approved goes to him instead of being built.
   What it found and changed (before and after shots in `specs/NS-328/shots-4m/`, taken on a
   scratch stand-in API with made-up data, full and fresh-user modes):
   - Item 1: no change needed. A fresh user's Activity opens on "Finish setting up" and the
     Get started list ("12 things left to set up"); nothing claims sending is on.
   - Item 5: `questionPlace` numbers waiting questions ("Question 1 of 2") in the drawer and on
     the application page; one question gets no number.
   - Item 12: no change needed. With an API that answers, the line reads "Notifications are off
     in this browser."; "Couldn't check notifications." shows only when `GET /push/key` fails,
     which the old stand-in didn't serve.
   - Item 13: the Live centre adds "and 1 needs you" when marks wait for Paul (`waitingLine`),
     and a line under the marks says what one is (`MARKS_LINE`). The marks keep the company's
     first letter: a name under each would overlap its neighbours in the 360px cluster, and the
     rows right under it name every one. Past `MAX_MARKS` (10) the counts still count every
     application while only ten marks show.
   - Item 14: the drawer's pill says the API's band ("Strong match", "Worth a look", "Weak
     match"), not "Fit 82", green only for a strong match; the job's own page keeps the number.
   - Item 15: Activity's "Live" chip reads "See progress".
   - Item 16: no change needed. On a real phone (iPhone emulation: no hover) the key hint is
     hidden; the old shot was a desktop browser at phone width, which reports hover.
   - Item 17: on a wide screen the dock's dot has its state beside it in words (`DOT_WORD`:
     "All working", "Needs a look", "Can't check"); its label for screen readers is unchanged.
   - Item 18: the top-right picture has its word, "Sign out", and its panel ("Your sign-in")
     holds Add a passkey and Sign out only; the Settings link that repeated the Account tab is
     gone.
   - Item 23: a gathered card of one line shows that line, not "Show the step" over the same
     line (`foldsBehindTap`).

## Rules
- ADR-0038 (Proposed; relayed as Paul's decision of 2026-12-02, to be confirmed by him): the main
  button is calm blue, never coral.

- Never loosen a test. A sentence that fails is rewritten, not excused.
- Each slice gives before and after screenshots at 390 and 1280, and an old-to-new wording table.
