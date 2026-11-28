# NS-281: Give the drafts their callers: reply drafts to Gmail drafts, follow-up nudges, answer drafts

Status: slices 1 (#471), 2 (#479), 3a (#482), 3b (#487) and 3c-1 (#488) merged; slice 3c-2 in review (closes #459)
Requirements: RPL-002, RPL-004 (parent #117 cites RPL-001…004); ANS-004 and INB-004 are named on
#459 but not on its parent (see Open questions)
Rules that apply: ADR-0002, ADR-0014, ADR-0025, ADR-0016, `.claude/rules/db.md`, Paul's decision on
#400 (consent each run, no stored token, no schedule)

## Why
The drafting pieces are built and checked, but nothing calls them. An approved reply never reaches
Gmail (`writeReplyDraft` has no caller), follow-ups are never filed (`nudgesDue` / `nudgePackage`
have no caller), and the package step can't use a drafted answer.

## Behavior
Slice 1 (this PR): **approved reply → Gmail draft.**
- `funnel drafts` is a one-shot command Paul runs. It lists the `email_reply` requests whose newest
  live decision is an approval past its undo window by the Gate's clock, not undone, not withdrawn,
  with a stored `reply_draft` and no `reply_draft_record` for that decision
  (`readApprovedReplies`, `packages/db`, read-only, ids only, at most 50).
- Only when there is something to write does it ask Google consent (`authorizeCompose`:
  `gmail.compose` only, PKCE, the token in memory for this run, no refresh token).
- Each one goes through `writeReplyDraft` with the stored ledger (`dbMailLedger`), the Gate's
  `verifyApproval`, and the `gmail_drafts` kill switch and `gmail` breaker. It creates a draft and
  never sends.
- A write that throws, or a refusal no later run can clear (`NotFound`, `ContentMismatch`, a Gate
  refusal other than the undo window, claims exhausted, a different draft recorded), becomes a
  `mail.draft_write` dead letter, passed over until Paul retries it. `InProgress`, `HeldBack` and
  `UndoWindowOpen` wait for a later run. Gmail not answering (no answer, 429, 5xx) stops the run with
  no letter. A grant without compose stops it with `scope_missing`.
- It prints counts only.

Slice 2: **follow-up nudges** (RPL-004). `funnel inbox` runs a nudge step after the recruiter
replies, only while `FOLLOW_UP_NUDGES=on` (default off):
- `runNudges` (`packages/funnel`, `nudge.ts`) takes `nudgesDue` over `readNudgeCandidates` with
  `DEFAULT_NUDGE_DAYS` (7 applied, 5 interview), passing over lettered applications.
- It files at most 10 a run, looking at no more than 30. It skips one Paul already followed up on
  (a `SENT` message later in the thread, read by headers only, `paulAnswered` shared with the
  recruiter replies).
- It reads the reply headers, builds `nudgePackage` (fixed text per stage, nothing to cite) and
  files it through `fileReplyDraft` (Gate, `email_reply`). A filed nudge is the message's one live
  reply, so the next run's `nudgesDue` drops it.
- A failed read, bad headers, a no-reply sender or a refused filing is a `mail.nudge` dead letter;
  Gmail not answering stops the step with no letter. Nothing is sent.

Slice 3: **answer drafts** (ANS-004, ANS-005, ANS-006), in three PRs:
- 3a (packages/db, migrations 0114–0115): append-only `answer_draft`, one row per Gate `answer`
  request (its foreign key pins the request's id, kind and hash). `fileAnswerDraft` files the
  request (subject `answer:<answerId>`, `answerContentSha256`, no policy facts) and stores the
  draft in one transaction; `readAnswerDraft`; `readApprovedAnswerDrafts`; `bankApprovedAnswer`
  through `saveApprovedAnswer`.
- 3b (apps/api, apps/web): the Queue shows an answer's stored draft, and an `answer` request with
  no stored draft is never approved.
- 3c (packages/pipeline, apps/worker): when the package step leaves a required question
  `no_bank_answer`, `draftAnswer` drafts it (the `agent:answer-draft` switch plus a setting, both off
  by default) and files it; approved drafts are banked, so the next round reuses them. A drafted
  answer is never auto-approved: it waits for Paul as its own `answer` request. Two PRs:
  - 3c-1 (packages/pipeline, one read-only reader in packages/db): `draftableQuestions` (required
    free-text questions left at `no_bank_answer` whose narrative question code itself matched; never
    a model's pick, a choice field, or a negated or disguised label; each asked as the canonical
    question's wording with slots read as "the company", never the employer's label or name),
    `preparePackage`'s optional
    `onDraftable` callback (its result is unchanged), `draftMissingAnswers` over ports (at most one
    draft per application and question ever, none while an open draft answers the question, at most
    `MAX_DRAFTS_PER_RUN` (3) model calls a run, a draft with follow-up questions is Paul's, a
    held-back or failed call stops drafting without throwing), `answerIdFor` (one bank id per
    application and question), `bankApprovedDrafts`, and `readAnswerDraftKeys` (`packages/db`).
  - 3c-2 (apps/worker): the preparePackage activity banks approved drafts first, then drafts what
    the package step left, behind `WORKER_ANSWER_DRAFTS=on` (default off) and `agent:answer-draft`.
    It must also: cap model calls across the whole worker pass or day, not only per call of
    `draftMissingAnswers` (security review of 3c-1); decide how a draft that needs Paul is kept from
    being redrafted every day (3c-1 asks a question once a run only); turn a thrown `file` or
    `evidence` port into a dead letter; and record a span with the report's counts.

## Acceptance criteria
- [ ] `readApprovedReplies` lists only approved, effective, not undone, not withdrawn, unwritten
      `email_reply` requests with a stored draft (PGlite tests).
- [ ] `runDrafts` asks no consent when nothing is approved; writes each; records letters for lasting
      refusals and throws; skips the rest; stops on Gmail down and on scope missing (fakes).
- [ ] Run twice: a second run writes nothing new (the reader drops recorded decisions; the ledger
      answers `already_created`).
- [ ] `funnel drafts` is wired in `bin.ts` and named in AGENTS.md and the README.

Slice 3a:
- [ ] A filed draft is a pending `answer` request with no policy facts, and its stored row is what
      Paul approves; filing it twice stores nothing.
- [ ] The table refuses an update, a delete, a truncate, a row no request pins and another
      candidate's application.
- [ ] An approved draft past its undo window is listed, banked once, then listed no more; a
      withdrawn or pending one is never banked.

Slice 3c-2:
- [x] `WORKER_ANSWER_DRAFTS` is off by default and reads the Claude key and caps only when on;
      another value is refused by name.
- [x] The package step banks approved drafts before building, and drafts only what a stopped
      package left (activity fakes).
- [x] About 10 answer-draft model calls a UTC day across runs (`countRouteCallsToday`; concurrent
      runs may go a few over); a question drafting gave up on (including a store that threw) is a
      `pipeline.answer_draft` letter, passed over until Paul retries it; a request already open
      counts as drafted.
- [x] Banking and drafting each record a span with counts and reason codes only.
- [x] Drafting is its own activity after a stopped package (one attempt, 20 minutes, `patched`),
      reading its questions from storage; its failure is the run's letter, never a failed run.
- [x] On PGlite: a draft is filed for Paul, banked once he approves it, and never drafted again.

Slice 3c-1:
- [x] Only code-matched, required, free-text `no_bank_answer` questions are offered; a model's pick
      and a negated label never are (assemble tests).
- [x] `preparePackage` tells `onDraftable` the questions and returns what it returned before.
- [x] One checked draft filed per question, stories and atoms cited apart; off drafts nothing; never
      twice for an application's question or while an open draft answers it; at most 3 calls a run;
      follow-ups and needs-human file nothing; held back or failed stops without throwing (fakes).
- [x] `readAnswerDraftKeys` marks rejected and withdrawn drafts closed, scoped to the candidate
      (PGlite).
- [x] `bankApprovedDrafts` banks each approved draft and goes on past refusals and failures.

Slice 3b:
- [x] `GET /approvals/answer` (session only) answers the question in the canon's words, the kind,
      texts and cite counts, never an id; 404 with no draft; 401 without a session.
- [x] Approving an `answer` request with no stored draft answers `missing_answer` and never reaches
      the Gate; a reject still goes through (`missingAnswerDrafts`, PGlite).
- [x] The Queue's "Show the answer" words it through `answerLines`, and the batch summary words
      `missing_answer`.

Slice 2:
- [ ] Off by default: `runNudges` reads, builds and files nothing (fakes); `FOLLOW_UP_NUDGES`
      accepts only on/off, refusing others by name.
- [ ] One nudge per due application, built with its stage; none for one not yet due or silent over
      60 days (`MAX_NUDGE_SILENT_DAYS`).
- [ ] Run twice: once a nudge is filed (`replyFiled`), the next run files nothing.
- [ ] Skipped when Paul already followed up; a newly due application is filed even when 30+
      answered ones wait (most recently due first).
- [ ] A letter for each of `read_failed`, `invalid_headers`, `no_reply_address`, `file_refused`;
      Gmail or the filing's dependency failing stops the step with no letter.
- [ ] At most 10 filed and 30 looked at a run.

## Failure modes
- Consent cancelled or timed out: the run stops, prints the error's class name, nothing written.
- Gmail down / rate limited: stop, no letter; the claim's lease lets a later run continue.
- Kill switch off or breaker open: `HeldBack`, skipped this run.
- Database refuses: the command prints the error's class name and exits 1.

Slice 2: Gmail down or a breaker stops the nudge step (the run prints why and exits 1); a bad
`FOLLOW_UP_NUDGES` stops the run before Gmail consent.

## Observability
`writeReplyDraft`'s `gmail.write_reply_draft` span and `reply.draft_created` event (existing);
`dead_letter.recorded` for each letter. No new event types. Slice 2: each filed nudge is the
Gate's `approval.requested`; each letter `dead_letter.recorded` (`mail.nudge`).

## Out of scope
Sending mail. A stored refresh token or a scheduled run (#400). A worker caller.

## Plan (slice 1)
1. `readApprovedReplies` (`packages/db`, `reply-approved-read.ts`), by `readApprovedPrepPlans`' rule.
2. `mail.draft_write` in `DEAD_LETTER_KINDS` (only a shape CHECK in the database: no migration) and
   its words in `apps/web/src/dead-letters.ts`.
3. `runDrafts` and `draftsCommand` (`packages/funnel`, `drafts.ts`), plain code over ports.
4. `funnel drafts` in `cli.ts`, wired in `bin.ts` (`authorizeCompose`, `writeReplyDraft`,
   `dbMailLedger`, `verifyApproval`, the stored guard), loaded only when a reply is waiting.
5. AGENTS.md, README and `.claude/rules/db.md`.

## Plan (slice 2)
1. `mail.nudge` in `DEAD_LETTER_KINDS` (shape-only CHECK: no migration), words in the web app.
2. `loadFollowUpNudges` (`FOLLOW_UP_NUDGES`, default off) and `.env.example`.
3. `runNudges` (`nudge.ts`) over ports; `paulAnswered` exported from `reply.ts`.
4. The step in `runInbox` after the replies, its report fields and printed lines; wired in `bin.ts`.
5. AGENTS.md and README.

## Plan (slice 3b)
1. `missingAnswerDrafts` (`packages/db`, `answer-draft-write.ts`), like `missingReplyDrafts`.
2. API ports `readAnswer` and `missingAnswers`; `GET /approvals/answer`; the decide guard with its
   own outcome, `missing_answer`, so the reply wording stays as it is.
3. Web: `answerLines` and `hasAnswerPreview` (`src/answer-draft.ts`), `AnswerPreview`, and the
   outcome's words in `summarizeOutcomes`.
4. AGENTS.md and `.claude/rules/web.md`.

## Plan (slice 3c-1)
1. `narrativeMatch` split out of `assemble.ts`'s answer step (no behavior change) and
   `draftableQuestions` on it.
2. `preparePackage(db, input, onDraftable?)`.
3. `readAnswerDraftKeys` (`packages/db`, read-only).
4. `answers.ts`: `draftMissingAnswers`, `answerIdFor`, `bankApprovedDrafts`, over ports.
5. AGENTS.md.

## Plan (slice 3c-2)
1. `draftMissingAnswers` takes a `maxCalls` budget and reports `gaveUp` (ids and codes only).
2. `countRouteCallsToday` (`packages/db`, `spend-write.ts`); `pipeline.answer_draft` in
   `DEAD_LETTER_KINDS` (shape-only CHECK: no migration) and its words in the web app.
3. `WORKER_ANSWER_DRAFTS` in `loadWorkerConfig` and `.env.example`.
4. `runAnswerDrafts` (`apps/worker/src/activities/answers.ts`): the daily cap and the letters.
5. The `preparePackage` activity banks first; a separate `draftAnswers` activity after a stop
   (`draftableForApplication`, one attempt, 20 minutes, `patched`); `answerDraftPorts` in
   `wiring.ts` (one gateway per candidate with the stored guard and spend cap).
6. AGENTS.md, `.claude/rules/worker.md`, README.

## Decisions made without Paul
- **Scope beyond the parent's requirements.** #459 cites ANS-004 and INB-004, which its parent #117
  doesn't (ADR-0016 item 2). The orchestrator relayed Paul's order for the follow-up issues ("Ok make
  sure there are issues for the what if do next and do them in order next", 2026-11-28, in the
  orchestrator's session), so #459 as written, answer drafts included, is in scope. Slices 1 and 2
  stay within RPL-002/RPL-004.
