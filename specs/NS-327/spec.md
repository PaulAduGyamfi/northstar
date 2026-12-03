# NS-327: Show what was actually sent on each application

Status: in progress (autonomous lane, ADR-0016)
Issue: #573 (agent-filed, `Parent: #493`)
Requirements: APPLY-008 (proof of submission), DSH-006 (an application's own page)
Rules that apply: ADR-0002 (approval is architecture), ADR-0016, ADR-0018, `.claude/rules/db.md`
(stored packages and proof are read only through named readers), `.claude/rules/web.md`

## Why
Once Northstar sends an application, Paul can't see what went out: the answers as typed, the
resume, when, and whether the job site confirmed it. The Apply Gateway already stores all of it
(`apply_submission`, `submission_proof`, the approved `application_package`).

## Behavior
- **Slice 1 (server, read-only).**
  - `readSentApplication` (`packages/db`, `sent-read.ts`): for the candidate's own application,
    its submission that finished `submitted` with its proof. Gives the site's kind, when it was
    sent, who approved it (Paul or one of his rules), the approved request's id, the proof's
    confirmation page HTML, what was typed by field name, and whether the resume sent is the one
    the approved package named. Null when Northstar never sent it (Paul's own "I submitted it"
    has no proof).
  - `GET /applications/sent?id=` (session only, `apps/api/src/sent.ts`): the time, the site,
    `approvedBy` (`you` or `rule`), the confirmation page's visible text (`htmlText`, then
    `postingText`, at most 200 characters: the employer's words, shown as text only), the
    answers as sent (each package answer's label with the value the proof says was typed; never
    the contact details, files or apply URL), the request id for the resume preview
    (`GET /approvals/resume`) and `sameResume`. `404 not_sent` when Northstar didn't send it,
    `503` when it can't be read.
- **Slice 2 (page).** An application's page shows "What was sent" under its status: when and on
  which site, who approved it, the confirmation the site showed, the answers, and the resume behind
  "Show the resume" (the Queue's own preview). When it went out with no stored proof (Paul sent it himself, or Northstar
  sent it but didn't recognize the last page and Paul confirmed it), it says Northstar has no copy,
  never who sent it.

## Acceptance criteria
- [x] The reader gives a sent application's proof and nothing for another candidate's, one not
      sent, one Paul sent himself, or a bad id (tests).
- [x] The endpoint builds its answer field by field: no contact details, files, apply URL, HTML or
      screenshot; the confirmation is plain text at most 200 characters (tests).
- [x] 401, 400, 404 and 503 as above (tests).
- [x] Slice 2: the page's words pass the plain-words and readability tests; screenshots.

## Failure modes
A failed read answers 503; the page shows `Unreadable` for that part only.

## Observability
Read-only: the `api.request` span. No event.

## Out of scope
The confirmation screenshot (it holds the whole page as an image; a later slice if Paul wants it).
An application the general form filler sent (NS-316, `ats: generic`): its package is stored in
`generic_application_package`, which this reader doesn't parse, so it would show no answers. None
can be sent yet (no generic driver); the slice that sends one reads it.
