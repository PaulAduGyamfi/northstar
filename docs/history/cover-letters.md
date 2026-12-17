# History: Cover letters

Moved word for word from AGENTS.md by NS-471. This is what each ticket built, in the
order it was written. The rules agents follow are in AGENTS.md; where this file and
AGENTS.md disagree, AGENTS.md and the code win.

- Cover letters (NS-390, #816), slice 1, in `packages/profile/src/cover-letter/`, off by default
  with no caller:
  - The `cover-letter` route drafts only a letter's body from three untrusted blocks: the job's
    requirement lines (`requirementLines`: trimmed, a line with a control or hidden character
    left out, at most 20 of 300 characters), Paul's voice notes and up to 6 of his stories and
    resume lines (`selectEvidence` against the requirements). It is never given the company, the
    role or Paul's name.
  - `validateCoverLetter` holds every body sentence (1–3 paragraphs, at most 10 sentences) to the
    answer-draft rules (`validateAnswerDraft`) and the reply-draft word rules
    (`claimWordFailures`, now exported: no link, symbol, lookalike letter, time or commitment word
    its quotes don't hold, no hidden space), within `COVER_LETTER_MAX_CHARS` (2,500) or the
    caller's limit.
  - The frame is plain code (`coverLetterParagraphs`): "Dear hiring team,", a fixed opening naming
    the role and company only when both are plain short text (`isSafeTitle`, `isSafeCompany`) that
    passes the body's word rules with no quotes and holds no digit or first-person word (`isPlainFramePart`; the
    company alone, else "this role"), the body, "Thank you for your time." and "Sincerely," with
    Paul's name when it is a plain name. The model's follow-up questions are never checked, so
    they are only ever shown to Paul, never put in a letter or a Gate request.
  - `draftCoverLetter` answers `off`, `drafted` or `needs_human` (`no_requirements`,
    `no_evidence`, `refused`, `truncated`, `invalid_output`, `provenance`, `voice`). Its fixtures
    are hand-written (ADR-0016 item 8); Paul records real ones. Storage and the Gate, Paul's own
    uploaded letter and filling a form's cover letter field are later slices.
  - Since slice 2a Paul's own letter (no migration): Account → Your details → "Your cover letter"
    (`/settings/cover-letter`, `app/settings/cover-letter/`, words in `src/cover-letter.ts`) sends a
    PDF to the API's `POST /profile/cover-letter` (session only, `apps/api/src/cover-letter.ts`;
    checked like a resume upload: a `.pdf` name, a PDF's first bytes, 1 byte to 5 MiB; `GET` gives
    its size and day, `POST /profile/cover-letter/remove` stops using it). `setCoverLetter`
    (`packages/db`, `cover-letter-write.ts`) stores it in `stored_file` and makes it current with a
    `profile.cover_letter_set` event (its SHA-256 and size only; `profile.cover_letter_removed`
    clears it; the newest of the two wins, `readCoverLetter`).
  - Since slice 2b-1 the Gate and To approve are ready for it:
    `readPackageInputs` gives `coverLetterSha256` (Paul's current letter), and
    `requestPackageApproval` refuses a package whose `coverLetter` isn't exactly it
    (`package.coverLetter`); a letter is never reuse, so it counts `new`. `packagesWithCoverLetter`
    and `readPackageCoverLetter` (`packages/db`, `package-cover-letter-read.ts`, read-only) say which
    waiting packages send one and give its stored PDF. `GET /approvals` marks such an item
    `coverLetter` (a failed read fails the queue), `GET /approvals/cover-letter` (session only,
    `apps/api/src/package-cover-letter.ts`) answers the PDF as base64, and `POST /approvals/approve`
    sends one to To approve (`approve_in_queue`), since the notification's page doesn't show it.
    The flag is `current`, or `changed` once Paul removed or replaced the letter while it waited:
    `POST /approvals/decide` never approves that one (`letter_changed`; he turns it down and
    prepares it again) nor any package with a letter in a batch (`approve_alone_letter`). The Gate
    checks a package inside its filing transaction and names only a letter whose file is stored.
    The card says the letter goes exactly as added, with any details saved inside the file, and
    "Show the cover letter" shows it from a `blob:` URL typed `application/pdf`
    (`app/approvals/cover-letter-preview.tsx`, words in `src/cover-letter-preview.ts`).
  - Since slice 2b-2 `preparePackage` (`packages/pipeline`) attaches it (`letterFor`) to a
    Greenhouse form that requires a cover letter and has its `cover_letter` upload
    (`coverLetterUpload`, `form.ts`), as `<First>-<Last>-cover-letter.pdf`
    (`coverLetterFileName`, `packages/domain`); an optional cover letter field stays empty, and
    with no letter stored, or only a paste-in box, the form still stops for Paul (`cover_letter`).
    Adding a letter clears that stop on the starter's next run. The Account page says it goes
    only where a form asks for one.
  - Since its general filler slice (ADR-0049, Proposed, amending ADR-0034 item 4) a generic
    package may name it too (`coverLetter`, a
    `PackageFile`, and the file key `cover_letter`; `packages/domain`): present exactly when a
    first-page field takes it, never on a later page, and absent otherwise, so older packages hash
    as before. `codePicks` maps only a required upload whose label names a cover letter and not
    the resume, from the producer's `MapContext.coverLetter` (`readPackageInputs`'
    `coverLetterSha256`: Paul's current letter, else the application's drafted one, named
    `coverLetterFileName`); an optional one stays empty, and with no letter it still stops
    (`cover_letter`). A cover letter box alone never makes a map application-shaped, and at most
    one box takes it. The Gate (`deriveGenericPackage`) takes a letter only when it is that SHA-256
    now, named `coverLetterFileName`, and only in a required box whose label names a cover letter;
    since this slice it also holds the resume to a box labelled as the resume, by the producer's own
    rule (`isResumeLabel`, `isCoverLetterLabel`, `packages/domain`'s `file-labels.ts`). `submitGeneric`
    re-hashes it before the claim (`FileChanged: coverLetter`) and uploads it named from Paul's
    name, and To approve sees it: `packagesWithCoverLetter` and `readPackageCoverLetter` read
    generic packages too (so the card, "Show the cover letter", `letter_changed` and the
    read-first rules hold), and `readGenericPackageView` names the field `cover_letter` ("your
    cover letter"). Since #816 slice 3's drafting covers it too (below); the
    `form-map` route's menu still doesn't offer it.
  - Since slice 3 Northstar can draft one when Paul has none of his own, only with a Claude key.
    Since its setting slice it is a feature setting, `cover_letters` ("Write cover letters" in
    Account → "How much Northstar does", `LIVE_FEATURES`; not in a preset; migration 0151 adds its
    key to `feature_setting`), on by default
    like the other AI steps (NS-398; Paul via the orchestrator, 2026-12-10). `coverLettersOn`
    (`apps/worker/src/features.ts`) reads Paul's stored value each time a package stops, else
    `WORKER_COVER_LETTERS` (its starting setting; a value other than on or off still stops the
    worker), else on; a failed read drafts nothing. Status always offers its `agent:cover-letter`
    switch (`FIXED`, `apps/web/src/system.ts`).
    - **When.** The job pipeline's draft step (`draftAnswers`) runs it after a package stopped,
      for a queued application that wants one (`letterWanted`, `packages/pipeline`,
      `cover-letter.ts`): a required `cover_letter` upload, no letter of Paul's or drafted one,
      and the rest of the package's inputs there.
      Since #816 also a general filler job (career site or Ashby): its stored page
      (`job_form` with ats `generic`, `storedPage`) with exactly one required upload labelled
      as a cover letter, not negated or disguised (the map's own rule: `checkFieldMap`, `codeKey`), on an apply page `genericApplyUrl` still
      names. After a letter is stored, the run hands the job to the general filler once more
      (behind `patched("ns-390-generic-letter-reprepare")`), which files it with the letter.
    - **Drafting.** `draftLetterForApplication` drafts through `draftCoverLetter` with the answer
      drafts' evidence (`draftEvidence`, `apps/worker/src/wiring.ts`). It frames the body with the
      job's stored title and company and Paul's name, and renders it with `renderCoverLetterPdf`
      (`packages/profile`, titled "<First> <Last> cover letter").
    - **Storage.** One append-only `cover_letter` row per application (migration 0146, `packages/db`,
      `cover-letter-draft-write.ts`: `saveDraftedCoverLetter` stores the PDF in `stored_file`, the
      checked draft and text, and `cover_letter.drafted` with ids only).
    - **Limits.** At most `MAX_COVER_LETTER_CALLS_PER_DAY` (3) calls a UTC day
      (`apps/worker/src/activities/cover-letter.ts`). A draft that needs Paul, or Claude refusing
      the request, is a `pipeline.cover_letter` dead letter (`letter_<reason>`), passed over until
      Paul retries it.
    - **Using it.** `readPackageInputs.coverLetterSha256` is Paul's own letter, else the
      application's drafted one. After a letter is stored, the run prepares the package once more
      (behind `patched("ns-390-letter-reprepare")`).
    - **Approving.** A letter counts `new`, so no rule approves it. `packagesWithCoverLetter` says
      `drafted`, and `GET /approvals` passes it as `coverLetterDrafted`. The card says Northstar
      wrote it (`DRAFTED_LETTER`). It is approved only alone, once "Show the cover letter" served
      it: the API's `read_letter_first`, marks shared through `createReadMarks`
      (`apps/api/src/read-marks.ts`), and the page's `mayApprove`.
  - Since NS-374's item 11 slice A (#794) a file Paul adds for another upload field of one
    application (a transcript, a work sample) can go too:
    - `setApplicationFile` and `readApplicationFiles` (`packages/db`, `application-file-write.ts`)
      store it with no migration: the PDF in `stored_file`, and one `package.file_added` event by
      `user` on the application with the field, SHA-256 and size.
    - It is accepted only for an open application and only for an upload field of the job's newest
      form other than the resume and cover letter (`extraFileFields`).
    - The package's optional `extraFiles` (at most 5, one per field, absent when none, so older
      packages hash the same) carries it, named `<First>-<Last>-file-<n>.pdf`.
    - The Gate takes only Paul's file for that field and counts it as `new`. The gateway re-hashes
      it (`FileChanged: extraFile`) and uploads it into its field.
    - Since slice B Paul adds one on the application's page ("Files this job asks for",
      `app/pipeline/[id]/files-form.tsx`), through the API's `GET`/`POST /applications/files`
      (session only, `apps/api/src/application-files.ts`, checked like the cover letter). The
      readers are `readApplicationFileView` and `packagesWithExtraFiles`
      (`application-file-read.ts`). To approve names the files a package sends (`GET /approvals`'
      `extraFiles`, `sendsFilesLine`), and such a package is approved only on its own card
      (`approve_alone_files`, `approve_in_queue`).
