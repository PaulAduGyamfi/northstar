# NS-523: Attach the approved resume and cover letter from the extension

Status: draft, waiting on ADR-0083 (Proposed)
Requirements: parent #1257 (workstream 4, task 2); issue #1313
Rules that apply: ADR-0083 (Proposed), ADR-0080, ADR-0048, ADR-0051, ADR-0034, ADR-0049, NS-454,
`.claude/rules/extension.md`, `.claude/rules/db.md`

## Why
After a one-click fill, Paul still downloads the resume from the web app and picks it in the site's
file dialog on nearly every application. The extension should attach the approved file itself, and
fall back to a download when a page won't take it.

## Behavior
Exactly as ADR-0083's Decision says:
- An armed match also serves the application's files: a handoff's package `resume` and
  `coverLetter`, or a by-hand or Copilot page's usable tailored resume. Each is read by hash and
  hashed again.
- The extension attaches each file through `DataTransfer` into the one visible, empty file input
  whose label says resume or CV (or cover letter), in the main frame, then reads it back by name and
  size.
- Otherwise the popup offers "Download your resume for this job".
- The audit event records each file's role, hash and size.

## Acceptance criteria
- [ ] The match serves files only for an armed application, never for a pasted code, never another
      hash, and no files when the stored bytes don't hash to the package's value.
- [ ] Real-Chromium tests: attaches only to a single labelled input; skips an unlabelled, full,
      hidden or disabled input, or one whose `accept` refuses the type; two fitting inputs attach
      nothing; the read-back mismatch counts as a refusal; nothing goes outside the main frame.
- [ ] The popup offers the download for each file it didn't attach, with no new permission
      (`manifest.test.ts` unchanged).
- [ ] The `*.prefilled` events carry role, hash and size only.

## Failure modes
- If the store can't be read or a hash doesn't match, no files are served and the fields still are.
  The popup offers no file download either, and says to download from the web app.
- If a page refuses the file or swaps the input, the popup offers the download.

## Observability
The files are on the existing `*.prefilled` events, and the span records a served-file count. Nothing new
on Status.

## Out of scope
Extra files (`extraFiles`), the pasted-code flow, any new extension permission, a report back of
whether the attach worked.

## Open questions
The two in ADR-0083: should by-hand and Copilot pages get files, and should files have their own
switch? Paul decides, by accepting the ADR or amending it.
