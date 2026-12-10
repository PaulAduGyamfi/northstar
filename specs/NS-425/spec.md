# NS-425: Activity and the metrics tell the truth from day one

Parent: #794 (Paul's audit, 2026-12-10). Issue #1011. Requirements: DSH-002, DSH-004, DX-003,
UX-014. ADRs: ADR-0050 (the built-in "Your profile only" rule), ADR-0053 (built-in kind rules).

## Problem

Activity and "Your results" said things that weren't true on day one:

1. **Rules.** "How Northstar is running" and the results read only Paul's saved "Strong matches"
   rule. The built-in "Your profile only" rule (`agent:profile-send`, on by default) also sends
   applications by itself, so the page said "Review required" and "Let Northstar send strong
   matches" while applications were going out with no click, and the week said "by your own rule"
   for applications a built-in rule sent.
2. **Replies.** "Heard back" and "Asked to interview" come only from status moves that the inbox
   makes from Gmail. Without Gmail connected they read 0, which looks like no company answered.
3. **Day one.** Before Paul adds a resume, the jobs he wants and somewhere to look, Activity said
   "No new matches yet", as if Northstar were looking. "Your results" showed "Nothing went out yet"
   tables before anything was ever sent, with its own next step beside Up next's.
4. **Counting.**
   - A tick of saved answers on a career site's package (NS-162 slice 3) counted as "answers you
     edited".
   - The week started on Monday UTC, not on Monday where Paul lives.
   - "New jobs found for you" listed jobs that already have an application.
   - The metrics put each application in its job's newest fit band, not the band it had when Paul
     applied.

## What changes

1. `operatingMode(running, sending, paused, otherRules, profileOn)`: the built-in rule on (from
   Status's switches, `profileSendOn`) reads "Automatic sending on", saying applications made only
   from Paul's details go out on their own. `weekLines` says "by a rule, with no click" instead of
   "by your own rule" (the API's `auto` counts every rule). `resultsNext` offers "Let Northstar
   send strong matches" only when neither rule is on.
2. `repliesState` (`src/results.ts`): from `GET /setup`, Gmail not connected or broken makes each
   count of 0 read "Heard back: connect Gmail to see this" (and the same for interviews; a count
   above 0 is real and still shows); connected,
   the open status proposals (`GET /inbox/status-proposals`) add "N emails to check in the Inbox"
   with a link. The metrics page's "Heard back" step says the same when Gmail isn't connected.
3. `noMatchesLine(setup)`: until a resume, the jobs he wants and a place to look exist, the jobs
   section says what Northstar needs first instead of "No new matches yet". "Your results" is
   hidden until the first application went out (`showResults`).
4. Counting:
   - `readResumeVariants` counts an edit only when some edit in the package's chain changed more
     than the career site package's later-page values (a tick).
   - `results(histories, now, timeZone)` starts the week on Monday in Paul's zone (`weekStartIn`,
     `packages/domain`): his stored alert zone, else `ALERT_TIME_ZONE`, else the machine's.
   - `newestMatches` leaves out a job with an application.
   - `readApplicationHistories` gives the band of the newest score at or before the first move to
     `submitted` (else the first score after it, for an application sent before any score; else
     none).

No migration. Nothing new is stored; no new endpoint.

## Tests

Each fix gets a failing test first: `activity.test.ts`, `results.test.ts`,
`activity-feed.test.ts`, `pipeline-metrics.test.ts` (the zone's week), and `pipeline-read`
tests in `packages/db` (tick edits aren't edits, the band at applying).
