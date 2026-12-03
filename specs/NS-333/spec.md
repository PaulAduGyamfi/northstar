# NS-333: Put Paul's name and contact line at the top of the tailored resume

Status: built
Requirements: TLR-001, TLR-004, TLR-005, APPLY-001
Rules that apply: ADR-0004 (no fabrication), ADR-0016 (autonomous lane), ADR-0020 (PDF and DOCX),
CPG-004 (locked facts)

Issue: #609 (agent-filed, `Parent: #605`), found by NS-332's beta acceptance test.

## Why
The tailored resume that goes out with an application starts at `EXPERIENCE`: it has no name,
email or phone. An employer receives a resume that doesn't say whose it is, and an ATS parser
looks for the name and contact line first. A resume with no name on it shouldn't go to an
employer before Paul tests.

## Behavior
- `MasterResume` gains an optional `contact` (first name, last name, email, phone or null), on
  the TypeScript type only (like `independentWork`): the `resume-tailor` route's schema never sees
  it, so a model can't write it.
- `tailorForJob` takes an optional `readContact` port and puts Paul's stored contact
  (`readContact`, `packages/db`) on the master. Its callers bind it: the worker's pipeline
  (`pipelinePorts`) and `profile tailor`.
- `renderResumeText` starts with a contact block when the master has one: the full name on the
  first line, then the email and phone joined by ` · `, before `SUMMARY`/`EXPERIENCE`. The PDF and
  DOCX renders lay out the same lines, with the name in bold at a larger size.
- The block is part of the render, so `tailorToPages` counts it toward the page budget (atom lines
  give way first) and the ATS re-parse check counts its words.
- The title and keyword scores read the render without the contact block, so a word of his name
  or email is never evidence for a job.
- `saveTailoredResume` takes the SHA-256 of the contact block (`contactSha256`) into the content
  it compares, never the contact itself: a changed name, email or phone stores a new version and
  PDF, and a job tailored before this change gets one with the name on its next tailor.
- It is Paul's own stored contact, not a claim: no atom cites it and the provenance check
  (`validateTailoredResume`) doesn't look at it.
- Without a stored contact nothing changes (the package step already stops on `no_contact`).

## Acceptance criteria
- [ ] A rendered text, PDF (read back with `pdfToText`) and DOCX start with the name line, then
      the email and phone line.
- [ ] Without a contact, the render is exactly what it was.
- [ ] `tailorForJob` with `readContact` stores a resume whose PDF starts with the name; the
      resume-tailor route's schema still has no contact field.
- [ ] NS-332's beta acceptance test asserts the sent resume carries the name.
- [ ] Checks pass in every package touched.

## Failure modes
A contact read that throws fails the tailor step like the other reads (the pipeline's retry and
dead letter). A character Helvetica can't encode shows as `?`, which the ATS check counts as a
missed word, as for every other line.

## Observability
No new events. `resume.tailored` keeps ids, counts and flags only: never the contact.

A name with a letter Helvetica can't encode (outside Windows-1252, such as "Ł" or a non-Latin
script) shows that letter as `?` in the PDF, as on every other line; the DOCX keeps it. Left for
Paul to decide (an embedded font is ADR-0020's call).

## Out of scope
A photo, address or links on the resume. Tailoring stored before this change is not re-rendered.

## Open questions
None.
