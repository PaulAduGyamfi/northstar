# History: The answer bank, answer drafting and factual answers

Moved word for word from AGENTS.md by NS-471. This is what each ticket built, in the
order it was written. The rules agents follow are in AGENTS.md; where this file and
AGENTS.md disagree, AGENTS.md and the code win.

- The answer bank (GH-59, ANS-005/006) in `packages/db` (`answer-schema.ts`, `answer-write.ts`):
  append-only `bank_answer` (versioned per canonical question), `bank_answer_citation` and
  `bank_answer_use`. `saveApprovedAnswer` stores an answer only with a live Gate approval of kind
  `answer`, subject `answer:<id>` and `answerContentSha256`: Paul's, or since NS-365 a rule's (below),
  and then only the stored draft exactly as filed (`DecidedByPolicy` otherwise); `readBankAnswer` and
  `recordAnswerReuse` serve reuse. No CLI or UI yet.
  Since NS-281 (slice 3a, migrations 0114–0115) a drafted answer can wait for Paul and then be
  banked: append-only `answer_draft` (`answer-draft-schema.ts`, `answer-draft-write.ts`), one row
  per Gate `answer` request (its foreign key pins the request's id, kind and hash, as
  `reply_draft`'s does; the application is the candidate's own). `fileAnswerDraft` files the
  request (subject `answer:<answerId>`, `answerContentSha256`, no policy facts, so it always waits
  for Paul) and stores the draft in one transaction (a replay stores nothing); `readAnswerDraft`;
  `readApprovedAnswerDrafts` (approved past the undo window by the Gate's clock, not undone or
  withdrawn, not yet banked; ids only, at most 50); `bankApprovedAnswer` banks one through
  `saveApprovedAnswer`, which verifies the approval again (a repeat stores nothing). Since
  slice 3b the Queue shows it: the API's `GET /approvals/answer` (session only) gives an answer
  request's question in the canon's words, its kind, texts and counts of the stories and atoms it
  cites (never an id), the web app's "Show the answer" words it (`answerLines`,
  `src/answer-draft.ts`), and `POST /approvals/decide` never approves an `answer` request with no
  stored draft (`missing_answer`, via `missingAnswerDrafts`); a reject still clears one. Since #794's
  audit it never approves one, alone or in a batch, before `GET /approvals/answer` served its text
  (`read_answer_first`, `answerRequestIds`, 30 minutes in memory), the card's Approve waits for
  "Show the answer", and "Decide several at once" never lists an answer. Since
  slice 3c-1 the producer exists as plain code in `packages/pipeline` (`answers.ts`), and since
  slice 3c-2 the worker's job pipeline calls it (below): `draftableQuestions` (`assemble.ts`) picks the required
  free-text questions a package left at `no_bank_answer` whose narrative question code itself
  matched (never a model's pick, a choice field or a negated or disguised label), each asked as
  the canonical question's own wording with every slot read as "the company" (never the
  employer's label or name, so no employer text reaches the model and a banked answer stays
  reusable), and `preparePackage` hands them to its optional `onDraftable` callback (its result is unchanged).
  `draftMissingAnswers` drafts each through `draftAnswer` and files it with `fileAnswerDraft`
  under `answerIdFor` (one bank id per application and question): never twice for an
  application's question (`readAnswerDraftKeys`), none while an open draft answers it, at most
  `MAX_DRAFTS_PER_RUN` (3) model calls a run, a draft with follow-up questions or one that needs
  Paul files nothing, and a held-back or failed call stops drafting without throwing.
  `bankApprovedDrafts` banks each approved draft through `bankApprovedAnswer`, going on past
  refusals and failures. `draftMissingAnswers` also takes a caller's `maxCalls` budget and names
  each question it gave up on (`gaveUp`: answer id and reason code only).
  Since NS-422 an approved shared answer (any kind but `this_application`) also wakes every other
  application whose newest stop waits on a banked answer (`no_bank_answer`; `readPipelineWork`'s
  `answer` key), since drafting files a
  question once while it is open: they no longer wait for the next day's run.
  Since slice 3c-2 the worker's `preparePackage` activity (`apps/worker/src/activities/pipeline.ts`)
  banks approved drafts before building a package, and when the package stops for Paul the
  pipeline runs its own `draftAnswers` activity (one attempt, 20 minutes, behind `patched`; a failure
  is the run's `answer_draft_failed` letter and never fails the run). It reads the questions again
  from storage (`draftableForApplication`, `packages/pipeline`, read-only) and hands them to
  `runAnswerDrafts` (`src/activities/answers.ts`), only while answer drafts are on: since NS-319
  slice 3 Paul's setting in the app (`answerDraftsOn`, read each time), else
  `WORKER_ANSWER_DRAFTS` (default on since NS-398), and only with a Claude key (`config.draftingLlm`:
  `ANTHROPIC_API_KEY` and the `LLM_*_CAP_USD` caps, read whenever a real key is set). It drafts about `MAX_ANSWER_DRAFT_CALLS_PER_DAY` (10) a UTC day across all runs
  (`countRouteCallsToday` over `llm_spend`, `packages/db`; read before drafting, so runs at the same
  time can go a few over), one gateway per candidate, through the gateway
  behind `agent:answer-draft`, the `anthropic` breaker and the spend cap (`answerDraftPorts`,
  `wiring.ts`), with Paul's approved stories, his resume's imported atom quotes and his reviewed
  voice as evidence. A request already open for the question counts as drafted; a store that throws
  is `file_failed`. Since NS-357 slice 3 Claude refusing the request itself (`isRequestRefusal`,
  `src/permanent.ts`: a non-retryable 400, 413 or 422; through the drafter's optional `isRefusal`
  port) gives up on that question as `model_refused` (a letter) and stops the run, so a shared
  cause costs one letter a run; any other error still stops the run with no letter. A question it gave up on is a `pipeline.answer_draft` dead letter (key
  `pipeline.answer_draft:<answer id>:<n>`, subject the application), passed over until Paul
  retries it. Banking and drafting each have a span (`pipeline.answers_bank`,
  `pipeline.answers_draft`: outcome, counts and reason codes only; `@northstar/worker` depends on
  `@opentelemetry/api` for them). Labels stay in the process: nothing about a question enters
  Temporal's history.
  Since NS-341 (#663) Paul can type the answer himself: the application page's "answer N
  questions" links to `/pipeline/<id>/answers` (`app/pipeline/[id]/answers/`, words in
  `src/typed-answer.ts`), which lists `draftableForApplication`'s questions in the known
  question's wording through the API's `GET /applications/questions` and saves one through
  `POST /applications/answer` (session only, `apps/api/src/typed-answers.ts`; `@northstar/api`
  now depends on `@northstar/pipeline`). The server reads the question again by field name,
  refuses one not waiting, one with an open answer already (`already_waiting`, checked again under
  the application's row lock), an answer over the form's limit and one naming the application's
  company (`names_company`: a banked answer is reused on later applications, so the name is
  written `{company}`), then files it with `fileTypedAnswer` (`packages/db`): the same `answer_draft`
  row and Gate `answer` request under a fresh bank id, citing nothing, the request filed as `user`
  through `requestTypedAnswer` (`approval-write.ts`, exported from that file only: answers only,
  no facts). It waits in To approve, which says "You wrote this answer yourself." (`writtenByYou`
  on `GET /approvals/answer`), and only Paul's approval there banks it. No migration.
  Since NS-374 item 10 (slice 2, migration 0149) a required free-text question no catalog question
  matches (`not_matched`, never disguised, a choice or optional) is drafted too, for that
  application only: `draftableQuestions(…, { unmatched: true })` asks it in the employer's own words
  (`askedAs`, the label trimmed to 1,000 characters, inside the route's `untrustedBlock`; prompt v3
  unchanged; never a negated question, as `genericDraftable`), and the drafter files it as kind `this_application` under the form field's own id
  (`fieldAnswerId`: `field-` and 16 hex) with the question stored (`answer_draft.question`, covered
  by `answerContentSha256` for that kind only). It is never rule-approved, never banked
  (`readApprovedAnswerDrafts` leaves it out, `bankApprovedAnswer` answers `NotBankable`) and never
  another application's. `readFieldAnswers` gives the application's approved ones to
  `readPackageInputs` (`fieldAnswers`), and assembly fills that field while the form still asks
  exactly the stored question and it fits (source `this_application`, counted `new`). Since the security pass of 2026-12-10 the producer names those fields to the Gate (`ownAnswers`, `filePackage`), and `requestPackageApproval` reads each again through `readFieldAnswers` (a text box of the stored form, that answer's id, the same question by `askedAs`, the value its text with only `{company}` filled) and refuses a package that names one wrongly; an edit names none. To approve
  shows "The job's question: …" (hidden characters removed) and that it won't be reused. Since
  the general filler's slice the general filler (Ashby pages too) uses them: its producer keeps the
  read page with the job (a `job_form` row with ats `generic`, `pageQuestions` / `storedPage`,
  `generic-form-store.ts`; each field's reader kind and length limit kept beside it, so an ATS's
  form hashes as before, and only Greenhouse forms offer extra uploads), a free-text field code
  finds no other key for takes the new value key `{ source: "this_application" }` while the stored
  question is exactly its label (`askedAs`, moved to `packages/domain`), and the Gate resolves it
  again from `readFieldAnswers`, on the first page only, in a text box (`mapProblems`'
  `own_answer_kind`). `draftableForApplication` maps a generic job's stored page again
  (`genericDraftable`): a narrative question with no banked answer in the canonical wording first,
  else the employer's words; never a negated, disguised, optional or choice field. A general filler
  handoff's missing fields are now named by the stored page's labels too (`readHandoffMissingFields`).
  Paul can also type one himself on
  `/pipeline/<id>/answers` (after turning a draft down, say): `GET /applications/questions` lists
  it in the job's own words (cleaned), and `POST /applications/answer` files it the same way, as
  his own, with the raw question stored and no company-name rule (it is never reused). Assembly
  fills `{company}` in it as for a banked answer (`adaptAnswer`).
  Since NS-203 slice 6 Paul can also edit a waiting answer from To approve: "Show the answer" has
  Edit (`app/approvals/answer-preview.tsx`, on the card and the Quick items card), which sends the
  text to `POST /approvals/edit-answer` (session only; empty, over 5,000 characters or naming the
  application's company is refused). `editAnswerDraft` (`packages/db`) withdraws the request by
  `user` and files his words through `fileTypedAnswer` in one transaction, so the edit cites
  nothing, waits for his OK and no rule approves it. A new subject, so no `approval_edit` row and
  no migration.

- Answer drafting (NS-135, ANS-004) in `packages/profile/src/answer/`:
  - `selectEvidence` picks Paul's stories and atoms by the question's words (plain code).
  - The `answer-draft` route drafts from them.
  - `validateAnswerDraft` requires every sentence to cite a given item with a verbatim quote,
    and its numbers and names (`names.ts`, NS-202) to come from what it cites. A story's title is
    shown to the model but is no evidence: quotes and names come from its four parts
    (`checkText`).
  - `draftAnswer` is off by default. Since NS-263 its prompt is v2 (follow-ups only when the
    evidence lacks what Paul did or how it turned out), recorded from the real model at 8/8.
    When on, a failing draft becomes `needs_human`.
  - Since NS-265 the eval's grader checks quotes against a story's parts without its title
    (`checkText`), as the app does; the v2 recordings scored 6/8 under it (two quoted a title).
    Prompt v3 adds "never quote a story's title", recorded from the real model at 8/8.

  Since NS-281 its caller is the worker's job pipeline (answer drafts, below), off by default.

- Factual answers (NS-141, ANS-001) from Paul's profile settings, plain code, no model:
  `profile_setting` in `packages/db` (`settings-write.ts`: `setProfileSetting`,
  `readProfileSettings`, `recordFactualAnswer`; append-only, newest wins, setting the same value
  stores nothing). `work_authorization`, `years_of_experience` and `previously_employed` are
  keyed by a qualifier (country, skill, company), never defaulted. `factual.ts` in
  `packages/profile` types each value (`parseSettingValue`) and `answerFactual` answers a
  matched factual question in its own form (Yes/No, a number, the value), finding a keyed
  field's qualifier as a whole word in the question, or says why not (`not_factual`,
  `no_setting`, `no_qualifier`, `form_mismatch`). Every answer shows the canonical question and
  the setting used and is marked for review. No form filling yet (NS-161).
  Since NS-298 (slice 4) also in the app: the API's `GET` and `POST /settings/answers` (session
  only, `apps/api/src/answers.ts`): each answer is checked by `parseSettingValue` and, for a keyed
  field, `parseQualifier` (the `profile settings set` checks, exported by `packages/profile`), then
  stored through `setProfileSetting`; a refusal is `400 invalid:<check>`, never the value. The web
  app's "Answers for application forms" (`/settings/answers`, `src/answers.ts`), listed on
  `/settings`; Activity's checklist and `pnpm beta:check` point to it.
  Since NS-397 (#835, migration 0144) also seven Yes/No eligibility questions, with no qualifier:
  18 or older, proof of age, a government agency in the last 5 years, a prominent public position
  (yours, a family member's or a close associate's) in the last 5 years, a government contract,
  outside work kept if hired, and a non-compete or other restrictive covenant. `answerFactual`
  answers them only in known wording (`KNOWN_WORDING_FIELDS`, `packages/domain`: every word of the
  form's question is one of their own wordings' or a filler word, `isKnownWording`), so "Are you
  under 18?", "…in the last 10 years?" or "Is your spouse bound by…" wait for Paul. A leading "If
  hired," still reads as a yes/no question (`IF_HIRED`). They count as `new`, as every factual
  answer does.
