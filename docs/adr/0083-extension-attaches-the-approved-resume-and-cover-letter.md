# ADR-0083 — The extension attaches the approved resume and cover letter in an armed fill

**Status:** Accepted as written (Paul, 2026-12-18: "Accept ADR-0082", given for this record
before it was renumbered from 0082 to 0083; both open questions are settled as proposed) ·
**Date:** 2026-12-18 · **Amends:** ADR-0080 ("Never: a file") and
ADR-0048 ("Never … the resume or any file"); ADR-0051 the same way for label fills

## Context
Since NS-522 (ADR-0080 option 1, Accepted), Paul arms one application in the web app, opens the
job site and presses "Fill this form" in the extension. The fill leaves out every file:
- ADR-0080: "**Never:** a file (the resume and cover letter stay Paul's own upload)".
- ADR-0048: "Never an answer draft waiting in To approve, the resume or any file".
- `fillForm` and `fillByLabel` skip every `type="file"` input (`prefill.ts`'s `NEVER`,
  `by-hand.ts`), and tests pin that (`prefill.test.ts`, `by-hand.test.ts`).

So on every application Paul still downloads the resume from the web app and picks it in the
site's file dialog. Since NS-477 (ADR-0078) nearly every application is filled this way.
Paul's directive (2026-12-18, #1257 workstream 4, task 2) asks the extension to attach the
approved resume, and the cover letter where the form asks, with a download as the fallback. #1313
(NS-523) is that task.

Facts this rests on:
- **The files.** A package names its files by content hash: `PackageFile = { fileName, sha256 }`
  (`packages/domain/src/apply-package.ts`), with `resume` and a nullable `coverLetter`. The bytes
  live in `stored_file` (append-only, PDF or DOCX, at most 5 MiB), and a database check makes the
  hash the bytes' own. `readStoredFile` reads them by hash.
- **The gateway already uploads them** (ADR-0034, ADR-0049). It re-reads each file by hash and
  re-hashes it at send time (`approvedFiles`, `FileChanged`, NS-454). It uploads only to a field
  whose label code says resume or CV, or cover letter, and every other required file field stops.
- **By-hand and Copilot pages have no package.** Their resume is the job's usable tailored
  resume (`readApplicationResumePdf`, NS-403), the same PDF that `GET /applications/by-hand-resume`
  (`auth: "session"`) gives Paul to upload himself. They have no approved cover letter.
- **What a stolen extension token gets today.** Inside a window Paul armed, once: the armed
  application's contact details and answers (ADR-0080). No endpoint with `auth: "extension"`
  serves file bytes.
- **Permissions.** The manifest grants `activeTab`, `scripting`, `storage` and
  `http://127.0.0.1/*`, pinned by `manifest.test.ts`. There is no `downloads` permission.

## Decision

### 1. Which files, and only in an armed fill
- An armed match (`POST /extension/handoff-match`, ADR-0080) may also carry files. A pasted code
  never does.
- **For a handoff:** the package's `resume`, and its `coverLetter` when it isn't null. That is,
  exactly the files Paul approved for that application. The approval is re-checked at the moment
  of the read, as `readHandoffPackage` does for the fields today.
- **For a by-hand or Copilot page:** the job's usable tailored resume, the one
  `readApplicationResumePdf` reads, and no cover letter. This is the file Paul would otherwise
  download from the application's page.
- The bytes are read with `readStoredFile` by the stored hash and hashed again before serving. A
  hash that doesn't match, a missing file or a store that can't be read serves no files: the
  fields are still served and the popup offers the download (item 4). It never serves another
  file, any `extraFiles`, or a file named by the request.
- Each file goes out as `{ role: "resume" | "cover_letter", fileName, sha256, byteSize, base64 }`,
  with the package's file name, or the by-hand name `resumeFileName` builds.

### 2. Where a file may go
The extension attaches a file only:
- after Paul's press, inside the same injection as the fill, into the tab's main frame only, after
  the page's own address is checked again (the fill's `at`), as today;
- into an `input[type="file"]` whose label says resume or CV for the resume, or cover letter for
  the letter. For a package fill, the ATS adapter's own file field names (`files` in `ADAPTERS`)
  count as that label. The label is read with the by-label normaliser (`fillByLabel`), never by a
  model or a loose match;
- when exactly one input on the page fits that role. None, or two or more, attach nothing for
  that role;
- when the input is visible and enabled, holds no file yet, and has an `accept` that is empty or
  allows the file's type.

It never attaches into any other file input, never twice, never clicks an upload button or opens
a file dialog, and never submits.

### 3. How it attaches, and the read-back
- It builds a `File` from the bytes with the file's name and type, puts it in a `DataTransfer`, sets
  `input.files`, and fires `input` and `change` on that input only.
- It then reads the input back: one file, the same name, the same size. Anything else counts as a
  refusal (item 4). It never retries the attach.
- The bytes exist only in the popup's and the injected function's memory. They are never written to
  `chrome.storage`, the page's storage or a log.

### 4. The fallback: a download from the popup
When a served file couldn't be attached (no fitting input, a refusal or a failed read-back), the
popup shows "Download your resume for this job" (or "… cover letter …"). The button saves that
file's bytes under its file name through a blob URL inside the popup. When no file was served
(item 1's failures), the popup says to download it from the application's page in Northstar.
- No `downloads` permission: `manifest.json` and `manifest.test.ts` stay as they are.
- The button exists only while the popup is open. The bytes go when it closes.

### 5. Audit, logs and the switch
- The served match's `handoff.prefilled` or `by_hand.prefilled` event also records each served
  file's role, hash and size, never its name or bytes (`.claude/rules/db.md`: "events carry the
  hash and size only"). It is written before anything leaves, as today.
- No file name, byte or address goes into a span, log or error. The span records only how many
  files were served.
- The extension doesn't report whether the attach worked. That needs another endpoint, and the
  web app's button already shows "Used by the extension at …".
- Files ride on ADR-0080's switch (`agent:one-click-fill`). With it paused, nothing is served.

## Alternatives considered
- **A separate `auth: "extension"` file endpoint, called after the match.** A second read under
  the same arm, with its own audit and race. Carrying the files on the match keeps one arm to one
  read.
- **Files on the pasted-code flow too.** The issue scopes this to the armed window, and the code
  flow is the fallback, which stays as it is (ADR-0080).
- **The `downloads` permission for the fallback.** Not needed: a blob link in the popup saves the
  file without a new permission.
- **Clicking the site's own upload button, or dropping the file on a drop zone.** These are
  page-script behaviour the extension doesn't control, and dropping fires events on elements
  that aren't the input. Rejected; such a page gets the download.
- **Attach into any file input when there is only one.** Rejected: a lone "Portfolio" or
  "Transcript" input would get the resume. The label must say resume or cover letter.

## Consequences
- Paul no longer downloads and picks the resume on most applications. Where a page refuses, he
  gets the same file from the popup in one click.
- **A stolen token, inside a window Paul armed, now also gets the armed application's resume, and
  its approved cover letter**, once. That is more personal text than ADR-0080's fields alone. The
  window, the single use, the limits and the `extension.arm_reused` warning are unchanged, and a
  file outside an arm is still never served.
- The match response is larger: up to two files of at most 5 MiB, base64 in JSON.
  `server.ts`'s response path must allow it; its request limit (4 KB) is unchanged.
- The tests that pin "skips a file input" stay for the field fill. The attach is a separate step
  with its own tests in real Chromium: the label rule, a single fitting input, `accept`, a full
  input, a refusal, the read-back, and nothing outside the main frame.
- ADR-0080's and ADR-0048's "never a file" lines become "never a file outside an armed fill under
  ADR-0083". `.claude/rules/extension.md` changes in the code's PR.

## Settled on acceptance
- **By-hand and Copilot pages** get the job's usable tailored resume (item 1), the same file
  Paul uploads himself today. No Gate approval covers it.
- **The switch.** Files share ADR-0080's `agent:one-click-fill` switch; there is no separate one.
