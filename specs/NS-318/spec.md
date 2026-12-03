# NS-318: See the tailored resume before approving, and live progress for every application

Parent: #493 (beta launch). Issue: #562 (titled NS-317; renumbered NS-318 after a collision with #561). Requirements: APR-002 (Paul sees what goes out before he
approves), TLR-003 (the diff view), UX-020 (status in plain words), OBS-001 (if it isn't in the
feed it didn't happen).

## Why

Paul ran the beta, and it fell short of his success criteria. He can't see the resume an
application will send before he approves it (S1). And he can't tell where each application is
right now (S2).

## What

1. **To approve shows the resume.** An application request's card shows the tailored resume it
   sends, before Approve:
   - the stored PDF, the package's own resume file, read from `stored_file` by its SHA-256,
     candidate-scoped and read-only;
   - a short "What changed from your resume" list: lines used of the resume's lines, skills added
     for this job, and the projects section;
   - the job's requirements the resume doesn't claim.
2. **Live progress.** Each application says where it is now, in plain words: Found → Matched →
   Tailoring your resume → Filling in the form → Waiting for your OK → Sending → Sent, or
   "Needs you: …".
   - It shows on the Pipeline card and on the application's own page.
   - Today gets a "Working on now" strip that polls every 5 seconds.
   - It is derived from stored events and pipeline state. No new writes.

## Slices (each under ~300 lines)

- **1a (this PR):** `readPackageResume` (`packages/db`, read-only) and
  `GET /approvals/resume` (session only, `apps/api/src/package-resume.ts`).
  - The response is the PDF as base64, the change counts and added skill names, and the
    not-claimed requirements.
  - It never includes an atom id, validation, score, contact or apply URL.
  - Employer text goes through `postingText`.
- **1b:** the Queue card shows it ("Show the resume": the PDF in a frame from a `blob:` URL, an
  "Open it" link, the change lines and the not-claimed lines in plain words).
- **2a (this PR, asked for by the orchestrator after the NS-332 acceptance screenshots):** Today's
  Activity reads by application, not as a log.
  - `readFeedNames` also names a submission's and an approval request's lines, through their
    application, and gives each named line its job's id.
  - `GET /feed` sends a `jobKey` for it: the first 16 hex characters of the job id's SHA-256, a
    key only, never the id.
  - The web feed (`feedDays(…, { byJob: true })`, `src/feed-progress.ts`) gathers a day's lines
    about one job into one card. The card is headed by where the application stands, in one plain
    sentence (`jobCardTitle` from the newest line that says: "Northstar applied to Backend
    Engineer at Globex"), with its steps behind "Show all 14 steps".
  - Paul's settings fold into one card a day ("You changed 4 settings"). A decision, undo or
    withdrawal of an approval, the auto-approval rules, a push that never arrived, a paused part (a
    safety switch), a stuck item and any line with no job stay on their own. Board reads are never
    summed, since a failed one must stay visible.
  - The application's own timeline is unchanged.
- **2b-1 (this PR):** each application's step, read-only.
  - `readApplicationProgress` (`packages/db`, `progress-read.ts`) gives, for the candidate's own
    applications, whether a tailored resume is stored for the job and the package step's stop
    (`package.needs_human`'s reason codes and counts) when it is the newest of the application's
    own events, so a status move since clears it.
  - The API's `GET /applications` and `GET /applications/timeline` give each application
    `progress`: a step code (`progressOf`, `apps/api/src/progress.ts`) and, for a package stop,
    the reason codes the page has words for (`NEEDS_CODES`; any other is left out). A queued
    application is `tailoring` until a resume is stored, then `filling`; `not_started` while the
    job pipeline is off (NS-319's setting, read like `POST /jobs/add`'s); `needs_you` with a stop.
  - A failed read leaves `progress` null and the page answers as before. A queued application
    whose pipeline setting can't be read has no step rather than a wrong one.
- **2b-2 (this PR):** the words (`apps/web/src/progress.ts`, codes read as text so a new one
  never breaks a page; an unknown step or code is left out).
  - My applications: a board card and table row show the step only where it says more than the
    status word (`cardStep`: waiting to be prepared, tailoring, filling, needs you), so one state
    is never named twice in other words (UX-020).
  - An application's page: one sentence for the steps that need one (`progressLine`: what a stop
    needs, in phrases such as "add your phone number and answer 2 questions"), then the journey
    Found → A strong match → Tailoring your resume → Filling in the form → Waiting for your OK →
    Sending → Sent with this step marked (`journeySteps`; a stop shows "Needs you" where the form
    is filled in, a job-site check "Needs your hands" where sending happens; none for a closed one
    or one Paul turned down, whose sentence already says so).
  - Today's "Working on now": the applications Northstar is moving (tailoring, filling, sending),
    newest status change first, at most 5, each a link to its page, asked for again every 5 seconds
    (`WorkingNow`, rules in `workingNowPoller`: nothing asked while the tab is hidden or a read is
    still out, a 401 stops it). "Northstar isn't working on an application right now." when none;
    until the list has been read it says it can't be read, and that line goes once it is.

## Rules

- Read-only: nothing here writes a row or an event.
- Every read is scoped by the server's candidate. A request that isn't the candidate's own
  application package answers 404, and a store failure answers 503, never 404.
- The PDF bytes and resume lines go to the page only, never into a span, an event or a log.

## Tests

- **db:** the reader gives the package's own PDF, its version and the import's line count, and
  nothing for another candidate's request or a bad id.
- **api:**
  - the response is built field by field: no atom id, and hidden characters are removed from
    requirements;
  - a stored version of another shape gives no changes;
  - 404, 503, 400 and 401 as above.
- **web (1b):** the change and not-claimed sentences, exactly; the PDF decoding refuses what isn't
  base64 or a PDF; the Queue card shows "Show the resume" before "Show the answers" with one main
  button. The blob URL's lifecycle (made on show, revoked on hide or unmount) is plain React state
  and an effect's cleanup, read in review, not tested.
