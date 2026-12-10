# NS-390: Cover letters written only from Paul's cited stories and resume lines

Status: slice 1 built
Requirements: APPLY-001/002 (application packages), ANS-004 (cited drafting), ANS-007/008 (voice)
Rules that apply: ADR-0002 (Gate), ADR-0004 (no fabrication), ADR-0006 (model routes), ADR-0013
(evals), ADR-0016 item 8 (hand-written fixtures), `.claude/rules/llm.md`, `.claude/rules/tests.md`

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

- Storage, the Gate request and showing the letter in To approve (slice 2).
- Paul's uploaded letter (slice 3).
- Filling a form's cover letter field (slice 4).
- Real recordings and the real baseline (Paul: `eval cover-letter --record --update-baseline`).

## Open questions

- Whether a form's cover letter is a text box or a file decides slice 4's shape. Greenhouse takes
  either (`cover_letter` file, `cover_letter_text`); the general filler sees both.
