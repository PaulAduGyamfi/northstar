# NS-334: Title the tailored resume PDF with Paul's name

Status: built
Requirements: TLR-005
Rules that apply: ADR-0016 (autonomous lane), ADR-0020 (PDF and DOCX)
Issue: #621 (agent-filed, `Parent: #609`). Paul asked for it through the orchestrator, 2026-12-02:
"<First> <Last> resume", with no company name.

## Why
The tailored PDF has no document title. When Paul opens it from To approve, the browser tab shows
a blob id. A viewer, or an employer's download, shows a file id or nothing at all. None of them
says whose resume it is.

## Behavior
- `resumeTitle(master)` (`tailor/render.ts`) is "<First> <Last> resume" from Paul's stored
  contact, spaced like the name line, and "Resume" when no contact is stored.
- `renderResumePdf` sets it as the PDF's title and sets the viewer preference that shows the title
  in place of the file's name (`showInWindowTitleBar`).
- `renderResumeDocx` sets the same title, with characters that XML forbids replaced by "?".
- The title comes from the master alone, so it never names a company or job. Every employer sees
  the same title.

## Acceptance criteria
- [x] A PDF read back has the title and the display-title preference (test).
- [x] Two jobs' PDFs have the same title (test).
- [x] Without a contact, the title is "Resume" (test).
- [x] The DOCX's `docProps/core.xml` has the title (test).
- [x] Checks pass for `@northstar/profile`.

## Failure modes
None new. The title is a UTF-16 string in the PDF, so any letter in the name is kept there, even
one Helvetica can't draw.

## Observability
No new events or spans.

## Out of scope
The PDF's other metadata (author, producer). Stored PDFs are not re-rendered: a job gets the
title on its next tailor.
