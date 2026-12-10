# NS-390: Cover letters written only from Paul's cited stories and resume lines

Status: slices 1, 2a, 2b-1 and 2b-2 built; slice 3 (drafted letters) in progress
Requirements: APPLY-001/002 (application packages), ANS-004 (cited drafting), ANS-007/008 (voice)
Rules that apply: ADR-0002 (Gate), ADR-0004 (no fabrication), ADR-0006 (model routes), ADR-0013
(evals), ADR-0016 item 8 (hand-written fixtures), ADR-0034 and ADR-0049 (the general filler's
files), `.claude/rules/llm.md`, `.claude/rules/tests.md`

Issue: #816 (Parent #794, item 11).

## Why

A form that requires a cover letter stops its package today (`cover_letter` in `assemblePackage`
and `buildGenericPackage`), so Paul finishes every such application by hand. Northstar can write
one, but only from what Paul has already said about himself, and only with his approval before it
goes anywhere.

## Slices

1. **This slice.** The `cover-letter` route, its deterministic check, the fixed framing, and
   `draftCoverLetter`. Off by default, with no caller. An eval set with hand-written fixtures.
2. Storage and Gate filing (a migration; the orchestrator is asked first).
3. Paul uploads his own cover letter in the app.
4. A package's required cover letter field takes an approved letter instead of stopping.

## Slice 2 (decided with the orchestrator, 2026-12-10)

A drafted letter can't go out without storage: the package's cover letter is a file
(`PackageFile`, uploaded to Greenhouse's `cover_letter`), and a letter drafted on each run would
change the package's inputs on every rerun. So Paul's own letter comes first, with no migration,
and drafted letters wait for a table (in the migration line).

- **2a (this slice).** Settings → "Your cover letter": Paul uploads a PDF, checked like a resume
  (a `.pdf` name, a PDF's first bytes, 1 byte to 5 MiB). `setCoverLetter` stores it in
  `stored_file` and records `profile.cover_letter_set` (its SHA-256 and size); the newest of that
  and `profile.cover_letter_removed` is the current letter (`readCoverLetter`). A profile setting
  can't hold it: `profile_setting`'s field list is a CHECK, so a new field needs a migration. No
  package uses the letter yet, so Paul never approves a package with a letter he can't see.
- **2b.** A form that requires a cover letter takes Paul's current letter (counted `new`), the
  Gate checks a package's letter is his current one, and To approve shows it ("Show the cover
  letter", like the resume).
  From 2a's security review, 2b must:
  - derive the letter's SHA-256 in the Gate's filing transaction from `readCoverLetter`, never
    take it from the producer, and check its `stored_file` row is the candidate's own;
  - keep each file pinned to its own source (the resume to `tailored_resume.pdf_sha256`, the
    letter to the cover-letter events), so neither goes in the other's field; the Apply Gateway
    already re-hashes both before it sends;
  - show the uploaded PDF only from a `blob:` URL typed `application/pdf`, as the resume preview
    does (it may hold scripts), and say it is sent exactly as uploaded, metadata included.

### 2b-1 acceptance (the Gate and To approve; no producer attaches a letter yet)

- [x] `readPackageInputs` gives Paul's current letter's SHA-256, or null (`package.test.ts`).
- [x] The Gate refuses a package whose letter isn't Paul's current one, or once he removed it
      (`package-approval.test.ts`); a letter counts `new` for every policy.
- [x] `packagesWithCoverLetter` / `readPackageCoverLetter` name the waiting packages that send a
      letter and give its stored PDF, the candidate's own only (`package-cover-letter.test.ts`).
- [x] `GET /approvals` marks them (a failed read is 503), `GET /approvals/cover-letter` answers the
      PDF (404 with no letter, 503 on a failed read, session only), and the notification's Approve
      sends one to To approve (`approvals.test.ts`, `package-cover-letter.test.ts`, apps/api).
- [x] The card's line and the preview's shapes (`cover-letter-preview.test.ts`, apps/web); the
      preview uses a `blob:` URL typed `application/pdf`.

- [x] From the reviews: the Gate checks a package inside its filing transaction, and only names a
      letter whose file is stored as the candidate's own. A package whose letter Paul removed or
      replaced while it waited is marked `changed` and never approved (`letter_changed`); a package
      with a letter is never approved in a batch (`approve_alone_letter`). The card says the file
      goes as added, with any details saved inside it.
- Approving on the card doesn't require "Show the cover letter" first (unlike a rule-banked answer):
  it is Paul's own file, uploaded by him, not drafted text.

### 2b-2 acceptance

- [x] `preparePackage` attaches Paul's current letter, named `<First>-<Last>-cover-letter.pdf`,
      to a form that requires a cover letter; before he adds one it stops for him
      (`cover_letter`), and once he does the package is filed (`prepare.test.ts`).
- [x] A form whose cover letter field is optional gets no letter (`prepare.test.ts`).
- [x] `coverLetterFileName` follows the resume's naming rule (`apply-package.test.ts`).
- [x] Settings says the letter goes only where a form asks for one, and is shown before approval.
- Not in this slice: the general filler's forms (their package has its own value keys).

### 2a acceptance

- [x] `setCoverLetter` stores the PDF and makes it current; the same letter again stores nothing;
      the newest wins; a removal stops using it but keeps the file; another candidate's letter is
      never read; an empty file stores nothing (`cover-letter.test.ts`, packages/db).
- [x] `POST /profile/cover-letter` refuses a non-PDF name, a renamed file, an empty file, one over
      5 MiB and a name with a control character before storing anything; `GET` answers the size
      and day only; remove says whether there was one; each needs Paul's session
      (`cover-letter.test.ts`, apps/api).
- [x] The page's checks and words (`cover-letter.test.ts`, apps/web), listed under "Your details".

## Slice 3: drafted letters (option A, from the orchestrator, 2026-12-10)

When Paul has no letter of his own, Northstar drafts one for an application whose form requires a
cover letter upload, stores it once, and the package sends it. Paul sees it in To approve before
anything goes out.

- **When.** Only after a package stopped for Paul, in the step that drafts answers
  (`draftAnswers`), and only when:
  - the form requires a cover letter and has its upload;
  - Paul has no current letter of his own;
  - the application has no drafted letter yet;
  - the rest of the package's inputs are there (posting, form, contact, tailored PDF), so a
    letter is never paid for on a package that can't go out anyway.
- **Off by default.** `WORKER_COVER_LETTERS=on` turns it on, and it needs a Claude key. The
  route's fixtures are still hand-written (ADR-0016 item 8). It is a starting setting only, like
  `WORKER_PREP_PLAN`: a switch on "What Northstar does for you" would need a `feature_setting`
  migration and would default on (NS-398).
- **Drafting.** `draftCoverLetter` runs through the gateway, behind `agent:cover-letter`, the
  `anthropic` breaker and the spend cap. Its evidence is the answer drafts' own: Paul's approved
  stories, his resume's imported quotes and his reviewed voice. At most
  `MAX_COVER_LETTER_CALLS_PER_DAY` (3) calls a UTC day.
- **Frame and PDF.** `coverLetterParagraphs` frames the body with the job's stored title and
  company and Paul's stored name. `renderCoverLetterPdf` (pdf-lib, as the resume) renders it,
  titled "<First> <Last> cover letter". The file is named `<First>-<Last>-cover-letter.pdf`.
- **Storage (migration).** Append-only `cover_letter`: one row per candidate and application,
  holding:
  - the PDF's SHA-256 (a `stored_file` row);
  - the checked draft (paragraphs, cites, follow-ups) and the letter's text;
  - the evidence ids and the prompt version.

  `saveDraftedCoverLetter` stores the file, the row and a `cover_letter.drafted` event (ids
  only; a fixed-word feed line) in one transaction. A second save for the application stores
  nothing.
- **Giving up.** A draft that needs Paul (no requirements, no evidence, refused, cut off, invalid,
  or a failed check) or Claude refusing the request is one `pipeline.cover_letter` dead letter per
  application. The application is passed over until Paul retries it, so the model isn't asked
  every day. The package's `cover_letter` stop stays its needs-you line.
- **Using it.** `readPackageInputs.coverLetterSha256` is Paul's own current letter, else this
  application's drafted one (only while its file is stored). The Gate's existing check then
  accepts exactly that file.
  - A letter Paul adds later wins. A package still waiting with the drafted one is marked
    `changed` and can't be approved.
  - After drafting, the run prepares the package again (behind `patched`), so it files that day.
- **Never auto-approved.** A letter counts `new`, which fails every package rule
  (`answers_reused`).
- **To approve.**
  - `GET /approvals` marks a package whose letter Northstar wrote (`coverLetterDrafted`).
  - Its card says Northstar wrote the letter from his stories, and it is approved only on its
    own card.
  - It is approved only after "Show the cover letter" served it to his session
    (`read_letter_first`, like ADR-0046's rule-banked answers).
  - It is never approved from the notification's page; every letter already goes to To approve.

- **Known limits.**
  - The daily cap is read before drafting, so runs at the same time can go a few over 3, as for
    answer drafts.
  - A letter is drafted once per application, ever. After Paul turns a package down, "Prepare it
    again" sends the same drafted letter, which he must read and approve again. To use another
    letter, he uploads his own.
  - The stored `draft` keeps the route's follow-up questions, which nothing checks. Nothing
    shows them; a later reader must treat them as unchecked model text.
  - A letter drafted but not stored is a `letter_save_failed` letter, so a store that keeps
    failing is visible.

### Slice 3 acceptance

- [x] `renderCoverLetterPdf` renders the framed letter, and `pdfToText` reads back every
      paragraph (`packages/profile`).
- [x] `saveDraftedCoverLetter` stores once per application, refuses another candidate's
      application, and the table refuses updates (`packages/db`).
- [x] `readPackageInputs` gives the drafted letter only when Paul has none, and only while its file
      is stored. `packagesWithCoverLetter` marks it `drafted`, and `current` per application.
- [x] `draftLetterForApplication` (`packages/pipeline`) drafts only in the cases above, stores a
      checked letter, and answers `needs_human` with the route's reason otherwise.
- [x] The worker's step:
  - drafts nothing while off, without a key, at the daily cap, or for an application passed over;
  - files a letter for a refusal or a failed check;
  - prepares again after a letter is stored.
- [x] A package with a drafted letter is never approved by a rule, in a batch, before its letter
      was served, or from the notification's page (`apps/api`).
- [x] The card's words for a drafted letter (`apps/web`).

## The general filler slice: a cover letter on any career site's form (from the orchestrator, 2026-12-10)

Today a general filler form with a required cover letter upload stops for good (`cover_letter`),
even when Paul has added his letter. This slice sends it there, the way slice 2b-2 does on
Greenhouse. ADR-0049 (Proposed) amends ADR-0034 item 4 for it. It passes Paul's robustness rule ("If any issues regress robustness skip and close
it"): it lets applications be made, adds no new surface (the same stored PDF, the same Gate and
upload path as the resume), and needs no migration.

- **Package.** `GenericApplicationPackage.coverLetter` (a `PackageFile`, optional) and the file key
  `cover_letter`: the letter is named exactly when a first-page field takes it, a field's value is
  its name, and no later page may take it. Absent, a package hashes as before.
- **Map.** Only a required upload whose label names a cover letter and not the resume takes it,
  from `MapContext.coverLetter` (the producer passes `readPackageInputs`' `coverLetterSha256`:
  Paul's current letter, else the application's drafted one). An optional one stays empty; with no
  letter the form still stops for Paul. A letter box alone never makes a map an application.
- **Gate.** `deriveGenericPackage` takes the letter only when it is that SHA-256 now, read from
  storage, named from Paul's name, so it counts as `new` like every generic value and no rule
  approves it. It reads each file box's label itself (`isResumeLabel`, `isCoverLetterLabel`, moved
  to `packages/domain`): the letter only into a required cover letter box, the resume only into a
  resume box, whoever built the package (the security review's should-fix). At most one box takes
  the letter.
- **Gateway.** `submitGeneric` re-hashes it before the claim (`FileChanged: coverLetter`) and
  uploads it as `coverLetterFileName`, never the package's string.
- **To approve.** `packagesWithCoverLetter` and `readPackageCoverLetter` read generic packages
  too, so the card says it sends a letter, "Show the cover letter" serves it, and
  `letter_changed`, `approve_alone_letter` and `read_letter_first` hold; the answers name the field
  "your cover letter".

### Decisions made without Paul

- Amend ADR-0034 item 4 with ADR-0049 (Proposed) so a second file, the cover letter, may go to a
  career site. Paul, relayed by the orchestrator on 2026-12-10: "give all agents my yes to
  everything that needs my approval".
- The Gate also holds the resume to a box labelled as the resume (the same rule the producer always
  used), since the security review found a file key took any file box at the Gate.

### Remaining (not in this slice)

- Drafting a letter for a generic form: `letterWanted` reads only Greenhouse forms, so a generic
  form with no letter of Paul's still stops for him.
- The `form-map` route's menu doesn't offer the letter (its picks only stand where code agrees).

### General filler slice acceptance

- [x] The package schema holds the letter to its field and page 1 (`packages/domain`).
- [x] The map fills only a required cover letter upload with the stored letter (`packages/pipeline`).
- [x] The producer sends Paul's letter and stops without one (`prepare-generic.test.ts`).
- [x] The Gate refuses any letter but the current one; To approve's readers see it (PGlite).
- [x] The gateway uploads the stored bytes under Paul's name and refuses changed bytes before the
      claim (`packages/gateways`).
- [x] The API and page name the field "your cover letter".

## The setting slice: cover letters as a feature setting (from the orchestrator, 2026-12-10)

Paul (relayed by the orchestrator): "make them a feature setting the way the other AI steps are",
on by default like NS-398's switches.

- `cover_letters` joins `FEATURE_KEYS`, `FEATURE_SPECS` (switch, `WORKER_COVER_LETTERS`, default
  on) and `LIVE_FEATURES` (`packages/domain`). It is not a preset key: presets keep their values,
  and a preset still matches whatever this switch says.
- The worker reads it each time a package stops (`coverLettersOn`, `apps/worker/src/features.ts`):
  Paul's stored value, else the settings file's, else on. `WORKER_COVER_LETTERS` is only the
  starting setting (`featureEnv`); a value other than on or off still stops the worker at start.
  A failed read drafts nothing (the step already answers `none` on any failure).
- Nothing is drafted without a Claude key, whatever the setting, and the step's `agent:cover-letter`
  switch, the `anthropic` breaker, the spend cap and the 3-a-day limit are unchanged.
- Settings → "What Northstar does for you" shows "Write cover letters" with what it does, costs
  and never does (`apps/web/src/feature-settings.ts`), and the API serves it from `LIVE_FEATURES`.
- Migration: `feature_setting`'s key CHECK lists the new key (held equal to `FEATURE_KEYS` by
  `packages/db`'s test). Its number waits for the lane's migration slot.

### Decisions made without Paul

- On by default, though the route's fixtures are still hand-written. Paul, relayed by the
  orchestrator on 2026-12-10: "Turn them all on by default" (#842) and "No more waiting for me I
  approve all bash commands and anything that needs approval"; the orchestrator confirmed it is
  the same case as NS-194's "Yes, on by default". Recording the route's eval with real answers
  stays on Paul's [P] list. Every drafted letter still waits in To approve, is approved only alone and
  only once "Show the cover letter" served it, and no rule approves it.
- Left out of the autonomy presets: choosing a preset never turns letters on or off, so a preset
  Paul picked doesn't silently change his choice here.

### Setting slice acceptance

- [x] The catalog lists it as a live switch, on by default (`packages/domain`).
- [x] `coverLettersOn` follows Paul's stored value, then the file's, then on (`apps/worker`).
- [x] The step drafts nothing while it is off, with no key, or when the setting can't be read, and
      drafts when nothing names it (`apps/worker`, `wiring.test.ts`).
- [x] The page has its words and its save line (`apps/web`); the API lists it.
- [x] Status offers `agent:cover-letter` from the start, so Paul can pause drafting before it
      ever runs (`apps/web/src/system.ts`).
- [ ] The migration widens the key CHECK, and Paul's stored value turns it off (`packages/db`,
      `wiring.test.ts`).

## Behavior (slice 1)

- **The model's input.** `coverLetterRoute()` reads three untrusted blocks:
  - the job's requirement lines (posting text): at most 20, each trimmed and at most 300
    characters, with any line holding a control or hidden character left out;
  - Paul's voice notes;
  - the evidence: up to 6 of his approved stories and resume lines, picked by
    `selectEvidence` against the requirement lines.

  It never sees the company, the role's title or Paul's name, so it can't write them.
- **The model's output.** `CoverLetterDraft`: 1–3 paragraphs of 1–5 sentences each (at most 10 in
  all), every sentence citing an evidence id with a verbatim quote, and up to 2 follow-up
  questions.
- **The check.** `validateCoverLetter(draft, evidence, limit)` (plain code) holds every body
  sentence to two sets of rules. Failures name a sentence by its place in the letter and the
  problem only, never the text:
  - the answer-draft rules (`validateAnswerDraft`): it cites, each quote is in its item and is
    2+ words, numbers come from its own quotes, names come from what it cites;
  - the reply-draft word rules (`claimWordFailures`): no link or address, symbol, lookalike
    letter, time or commitment word (salary, start, relocate, remote, sponsor…) unless its quotes
    hold it, and no hidden or unusual space.

  The body must fit `limit` characters (default `COVER_LETTER_MAX_CHARS`, 2,500).
- **The framing.** `coverLetterParagraphs(draft, frame)` is plain code; the model never writes it:
  - "Dear hiring team,"
  - one fixed opening:
    - "I am applying for the <title> role at <company>." when both are plain short text
      (`isSafeCompany`, `isSafeTitle`) and pass the body's word rules with no quotes
      (`isPlainFramePart`: no digit, link or address, symbol, lookalike letter, time, first-person or
      commitment word), so a planted title such as "Engineer (I accept any offer, can start
      soon)" never reaches the letter (the security review's finding);
    - "I am applying for a role at <company>." when only the company is;
    - "I am applying for this role." otherwise;
  - the checked body paragraphs;
  - "Thank you for your time."
  - "Sincerely," and Paul's stored first and last name when both are plain names, else no name.
- **`draftCoverLetter(deps, request)`**, the same shape as `draftAnswer`:
  - `off` unless `enabled: true`;
  - `needs_human` with no call when no evidence matches (`no_evidence`), or when no requirement
    line is left (`no_requirements`);
  - `needs_human` when the model refuses, is cut off or gives invalid output
    (`refused`, `truncated`, `invalid_output`);
  - `needs_human` when the check fails (`provenance`), or when a phrase Paul keeps deleting is
    present (`voice`);
  - otherwise `drafted`, with the draft and the ids of the evidence it was given.

  A transport error throws for the caller's retry.
- **Its label.** The route is "Drafting cover letters" on the spend card and the safety switches
  (`ROUTES`, both copies).

## Acceptance criteria

- [x] A body sentence with no cite, a quote not in its item, a number not in its own quotes, a
      name not in its cited items, a link, or a commitment word not in its quotes is refused, by
      sentence place only (`validate.test.ts`).
- [x] A body over the limit is refused.
- [x] The opening names the title and company only when both pass `isSafeCompany`/`isSafeTitle`,
      the company alone when only it does, and neither otherwise; a title or company with a digit,
      link, symbol, lookalike letter, time, commitment or first-person word never stands in it
      (`isPlainFramePart`); the signature leaves out a name
      that isn't plain (`frame.test.ts`).
- [x] `draftCoverLetter` answers `off`, each `needs_human` reason and `drafted` as above, on a
      fake gateway (`draft.test.ts`).
- [x] The route never puts the company, title or Paul's name in the request; requirement lines
      with hidden characters are left out (`route.test.ts`).
- [x] `pnpm --filter evals eval cover-letter` replays the hand-written fixtures at the baseline:
      a plain case, a planted instruction in a requirement line, a requirement the evidence can't
      back, and thin evidence that asks follow-ups.
- [x] The prompt is `packages/prompts/prompts/cover-letter/v1.md`, locked in `prompts.lock.json`.

## Failure modes

- **Follow-up questions** are the model's words, shaped by untrusted posting text, and are never
  checked. They are only ever shown to Paul as questions: never put into a letter, a package or
  a Gate request (a rule for slice 2).

- **The model.** It runs behind `agent:cover-letter`, the `anthropic` breaker and the spend cap,
  through the gateway like every route. A held-back call throws `HeldBack` for the caller. A
  refusal, a cut-off answer, invalid output or a failed check is `needs_human` with its reason
  code, so nothing unchecked reaches Paul.
- **The posting.** Its text is untrusted. An instruction planted in a requirement line can at
  most change which of Paul's own quotes the model uses, since every sentence must quote him.

## Observability

The gateway's `llm.call` span and call record, as for every route. No caller yet, so no domain
event in this slice. Slice 2 files the letter with the Gate, whose request is the feed line.

## Out of scope

- Real recordings and the real baseline (Paul: `eval cover-letter --record --update-baseline`).

## Open questions

- Whether a form's cover letter is a text box or a file decides slice 4's shape. Greenhouse takes
  either (`cover_letter` file, `cover_letter_text`); the general filler sees both.
