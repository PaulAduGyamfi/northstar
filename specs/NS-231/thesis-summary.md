# NS-231: Use the approved positioning thesis in tailored-resume summaries

Status: implemented
Requirements: DX-009, TLR-001, TLR-002
Rules that apply: ADR-0004, issue #245

## Why

A saved positioning thesis should give tailored resumes a consistent opening grounded in
approved evidence. The deterministic tailor currently leaves its summary empty.

## Behavior

The CLI and worker both read the latest approved thesis when tailoring. The tailor checks its
wording and citations against the same profile snapshot used for the resume. It uses the
approved sentence verbatim when the normal resume provenance check also accepts it. It measures
the PDF with the summary in place. When the summary cannot pass the checks or fit on one
page, the tailor fits the resume without it.

## Acceptance criteria

- [x] A supported approved thesis appears as a cited summary in the saved resume and PDF.
- [x] Missing, stale, or unsupported theses keep the existing output.
- [x] The existing page budget and resume provenance checks still apply.
- [x] The CLI and worker use the same tailoring path.

## Failure modes

If a resume has been re-imported and the thesis cites an old atom, it is left out. A thesis
that would not pass existing resume validation is also left out.

## Observability

The existing counts include the summary line. Its text and evidence stay out of events and spans.

## Out of scope

LinkedIn headlines, interview pitches, outreach copy, and changes to the model route.

## Open questions

None.
