# NS-310: Application moves in the feed use the Pipeline's status words

Status: in progress
Issue: #542 (Parent: #493)
Requirements: UX-020 (one status vocabulary), UX-045 (no loss copy), OBS-002 (the feed)
Rules that apply: `.claude/rules/web.md` (plain words), AGENTS.md

## Why
The beta walkthrough found that Today's Activity and each Pipeline timeline show status moves in
internal codes, for example "Application moved from queued to package ready" and "Application
is now discovered". The board calls the same states "found", "queued" and "awaiting you". So a
first-time user sees two names for one state, and moves inside one board column (discovered →
scored) read as nonsense.

## Behavior
Only `feedLine`'s generic `application.*` sentence changes (`packages/domain/src/feed.ts`).
Codes, payloads and events are unchanged, and the three special lines stay as they are (Paul
queued a job, prepared again, posting closed).

A move is worded by where it ended up, in one sentence, using UX-020's words:

| to | line |
|---|---|
| discovered | Found a job to apply to |
| scored | Checked how well the job fits you |
| queued | Queued: Northstar will prepare the application |
| package_ready | Prepared the application |
| awaiting_approval | The application is waiting for your OK |
| submitting | Sending the application |
| needs_human | The application needs your hands |
| submitted, by a handoff (`submittedVia: "handoff"`) | You sent the application yourself |
| submitted | Sent the application |
| confirmed | The company confirmed it got your application |
| in_process | You're interviewing for this job |
| offer | You got an offer |
| rejected, ghosted, withdrawn | The application is closed |
| missing or unknown | The application's status changed |

- A move back to `queued` from `awaiting_approval` with no reason code reads "Sent back to be
  prepared again".
- Endings never say "rejected" (UX-045).
- The job's title and company follow on screen, as they do today (`feedSubject`).

## Acceptance criteria
- [x] An exact-string test for every application status, and for the unknown and missing cases.
- [x] No line contains a status code (a test over `APPLICATION_STATUSES`).
- [x] The existing feed, db timeline and API tests are updated to the new strings.

## Out of scope
- The Pipeline pages (#519) and Today (#498).
- Feed lines in the third person and "profile graph" (NS-311, #543).

## Decision made without Paul
The issue suggested reusing the web's `STATUS_WORDS` with a parity test. Whole sentences per
status read better than "is now awaiting you", and they need no parity table. They still use
UX-020's words ("awaiting you" → "waiting for your OK", as the Queue's own title says).
