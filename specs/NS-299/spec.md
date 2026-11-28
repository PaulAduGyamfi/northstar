# NS-299: Add your resume in the app

Status: approved (autonomous lane, ADR-0016; parent #493, issue #510)
Requirements: CPG-001/002 (resume import), UX-001 (first run), RES-009 (spend cap), NFR-SEC-004
Rules that apply: `.claude/rules/web.md`, `.claude/rules/tests.md`, ADR-0004, ADR-0007, ADR-0021

## Why
The first setup step, adding a resume, is a terminal command (`profile import-resume`), which a
nontechnical person can't run. They should pick a file in Settings and see, in plain words, what
Northstar read from it.

## Behavior
- `resumeBytesToText(fileName, bytes)` (`packages/profile`, `text.ts`): the same reading as
  `fileToText`, from bytes in memory instead of a path; `fileToText` now reads the file and calls
  it, so the CLI and the app read a resume the same way.
- `POST /profile/resume` (`apps/api/src/resume-upload.ts`, session only): body
  `{ fileName, contentBase64 }`, at most ~7 MiB (a 5 MiB file in base64).
  - Before anything reads the file: the name must end in `.pdf`, `.docx`, `.txt` or `.md`; the
    base64 must be valid and decode to 1 byte … 5 MiB; the bytes must look like the type (a PDF
    starts `%PDF-`, a DOCX is a zip starting `PK\x03\x04`, TXT and MD are UTF-8 with no NUL
    byte). Otherwise `400` with a fixed code (`file_type`, `too_large`, `empty`).
  - Then the existing import (`importResume`: `profile-extract` route, provenance check,
    `writeProfileImport`), through the API's gateway with the stored `agent:profile-extract`
    switch, the `anthropic` breaker and the spend cap, as the CLI does. Re-uploading the same text
    stores nothing (`unchanged`).
  - The answer is a fixed outcome code plus counts: `added` (jobs = roles, lines = atoms),
    `unchanged`, `unreadable` (no text found, or the reader failed), `not_matched` (the provenance
    check refused the extraction, or the model's answer wasn't usable), `paused` (held back: 503),
    `unavailable` (Claude didn't answer, or storing failed: 503). Never text, a file name, an id
    or an error message.
  - The file is held in memory for the request only and never stored as a file: the import stores
    what it always stored (the profile graph and the text's SHA-256).
- `/settings/resume` (web): "Add your resume": a file picker (`accept` the four types) and an Add
  button. It checks type and size in the browser first, then sends the file and words the result
  (`resumeResultWords`, `apps/web/src/resume.ts`):
  - while sending: "Reading your resume…";
  - `added`: "Added: 4 jobs and 37 lines of experience.";
  - `unchanged`: "This is the resume you already added. Nothing changed.";
  - `unreadable`: "Northstar couldn't read that file. Try saving it as a PDF.";
  - `not_matched`: "Northstar couldn't match everything it read to your file. Try saving it as a
    PDF, or try again.";
  - `paused`: "Northstar is paused; try again later.";
  - type, size or a timeout get their own one-line fix.

## Acceptance criteria
- [ ] API tests: 401 without a session (and with the extension token), nothing read; wrong
      extension, wrong magic bytes, bad base64, empty and over 5 MiB are refused before the reader
      runs; held back answers 503 `paused`; the same file twice answers `unchanged` the second
      time; the answer never holds text, a file name or an id.
- [ ] profile test: `resumeBytesToText` reads TXT, MD and PDF bytes as `fileToText` does.
- [ ] web tests: every outcome's words, the browser-side type and size checks, none of #494's
      banned words.
- [ ] Settings index links to it (agent 2 owns the index, #508; told the path).

## Failure modes
- Claude down or slow: `unavailable`, nothing written (the import writes in one transaction after
  a clean extraction).
- Switch off, breaker open, spend cap reached: `paused`, nothing called.
- A garbage or hostile file: refused by type and size first; a parser failure is `unreadable`.
  A DOCX is a zip, and 5 MiB compressed can expand to gigabytes: `zipWithinLimit`
  (`packages/profile`, `zip-limit.ts`) inflates each entry with zlib's hard output cap (20 MiB in
  all, at most 1,000 entries) before mammoth sees it. pdf.js runs on the API's event loop with no
  time limit, so a PDF over `MAX_PDF_PAGES` (20) is refused before its pages are read. Both apply
  to the CLI too.

## Observability
`profile.import`'s existing span (outcome and counts), the `api.request` span, and the import's
existing `profile.imported` event. No resume text, file name or error message in any of them.

## Out of scope
- A page to read the imported experience back ("Your experience"): not built yet, so the success
  line doesn't link to one.
- Refreshing the Career DNA report after an upload (the CLI does it; a later slice).
- LinkedIn export and personal-site uploads.

## Open questions
None.
