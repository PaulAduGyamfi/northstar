# NS-390 (#816): a drafted cover letter for the general filler

Parent: #816. Requirements: APPLY-001 (packages), ANS-004 (drafting from Paul's evidence).

## Problem

Slice 3 drafts a cover letter when Paul has none of his own, but only for Greenhouse forms:
`letterWanted` reads `inputs.form` only when its ats is `greenhouse`. A career-site or Ashby form
that requires a cover letter upload stops at `cover_letter` for good, even with drafting on.

Since #912 the general filler's map and the Gate already take a letter for the generic package's
`cover_letter` file key, from `readPackageInputs.coverLetterSha256` (Paul's letter, else the
application's drafted one). Since #923 the general filler keeps the page it read as a `job_form`
row with ats `generic`. So the missing pieces are the "wanted" rule and the run's second filing.

## Change

1. `letterWanted` (`packages/pipeline`, `cover-letter.ts`): for a stored generic page
   (`storedPage`), a letter is wanted when exactly one required file field's label names a cover
   letter, not the resume, and is neither negated nor disguised (the map's own rule:
   `checkFieldMap`'s label check, then `codeKey`; two boxes the package schema refuses), the job still has an apply page
   (`genericApplyUrl`), and Paul's contact and the tailored PDF are stored. Nothing else changes:
   the same drafter, evidence, daily limit, storage and dead letters.
2. The job pipeline (`apps/worker`, `pipeline-run.ts`): after a stored letter, the once-more
   preparation hands a general filler job over again (`generic`); with `genericReprepare` the run
   then runs the general filler's producer on the browser pool, as the first time, and starts the
   filed round. A second hand-off is the same `generic_loop` letter. Behind
   `patched("ns-390-generic-letter-reprepare")`: older runs stop as they did, and the next day's
   run files it.

No migration, no Gate change: the Gate already resolves the drafted letter from storage.

## Decisions made without Paul

- Negated questions on career-site forms stay out of drafting (the open question from #923). It is
  the safer reading (ADR-0016's unclear-spec case).
- The wanted rule copies the map's own (`checkFieldMap`, `codeKey`) and doesn't call it, since the map also needs a
  letter to pick one. Both read `isCoverLetterLabel` and `isResumeLabel` from `packages/domain`.

## Tests

- `letterWanted` on a stored generic page: wanted; not for an optional upload, a text box, a box
  also naming the resume, a negated or disguised label, two letter boxes, a page that no longer parses, missing contact, resume or apply page, an
  application that left the queue, or an existing letter.
- On PGlite: a career-site page stops at `cover_letter`, wants a letter, and files with the drafted
  letter once it is stored.
- The run: the second hand-off files and starts the round; a page that still stops waits for Paul;
  an older run stops as before; a second hand-off is `generic_loop`.
