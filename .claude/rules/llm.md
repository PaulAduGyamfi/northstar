---
paths:
  - "packages/llm/**"
  - "packages/prompts/**"
  - "packages/agents/**"
  - "evals/**"
---

# LLM gateway, prompts, agents and evals (ADR-0004, ADR-0006)

`packages/llm` and `evals/` exist since NS-106 (ADR-0013); `packages/prompts` and the first
route (`profile-extract` in `packages/profile`) since NS-110, `story-draft` since NS-111.
`packages/agents` doesn't exist yet. Ask Paul before creating it.

- Load prompts with `loadPrompt(id, version)`. A new or changed prompt is a new file
  (`prompts/<route>/vN+1.md`) plus `pnpm --filter @northstar/prompts lock`; the lock test fails
  if a committed version changes.
- Register every route's eval set in `evals/src/routes.ts`; CI replays them all.
- Since NS-502 `evals/src/route-governance.test.ts` scans `packages/*/src` and `apps/*/src` for
  route definitions (`: Route<`, `satisfies Route<`, `as Route<`) and fails, naming the file and
  route, when one has an inline prompt, no `prompts/<route>/`, no `evals/<route>/cases.jsonl`, no
  entry in `evals/src/routes.ts` or no pin in `evals/src/tier-pins.ts` (the tier test reads it).
- Never run `profile import-resume`, `profile import-linkedin`, `profile show`,
  `profile interview` or `profile stories` yourself: they read and print Paul's real resume,
  LinkedIn export, profile, answers and stories. Test with the
  synthetic fixtures; Paul runs the real commands.
- The `job-extract` route (NS-114) lives in `packages/sources`; its values pass
  `checkJobProvenance` (dropped, never kept, when the page lacks them). Never run `jobs add` on a
  real link yourself; tests use the fake web in `packages/sources/src/test/fake-web.ts`.
- The `resume-tailor` route (NS-144) lives in `packages/profile/src/tailor/`. Call it only
  through `tailorWithModel`, which checks the output and falls back to the deterministic resume.
  It is off by default (`enabled: true` turns it on). Since NS-268 its prompt is v2 (lines open
  with a word their atoms contain, no titles) and its fixtures are real recordings (5/5).
  Since NS-567 (ADR-0096) the master's `skillEvidence` (current LinkedIn and site
  atoms) may back an added skill, never a line: keep those atoms out of the validator's line map.
- The `answer-draft` route (NS-135) lives in `packages/profile/src/answer/`. Every sentence
  cites a story or atom with a verbatim quote, checked by `validateAnswerDraft`. It is off by
  default (`draftAnswer` returns `off` unless the caller passes `enabled: true`). Since NS-263
  its prompt asks for follow-ups only when the evidence lacks what Paul did or how it turned out;
  since NS-265 it is v3 (never quote a story's title), and its fixtures are Paul's real
  recordings (8/8). The eval's grader checks quotes against a story's parts without its title,
  as `validateAnswerDraft` does. Turning it on is Paul's call; it has no caller yet.
- The `job-match` route (NS-138) lives in `packages/sources/src/fit/model-match.ts`. Call it
  only through `assistUnmatched`, which sends only what the rules left unmatched and keeps a
  proposal only when `checkJobMatches` finds its quote verbatim in a real atom. It is off by
  default (`enabled: true` turns it on); its fixtures are real recordings since NS-266.
- The `positioning-thesis` route (NS-152) lives in `packages/profile/src/thesis-draft.ts`. Call
  it only through `draftTheses`, which keeps a candidate only when `thesisProblems` finds
  nothing. It is off by default (`enabled: true` turns it on); its fixtures are real
  recordings since NS-266. Never run `profile thesis draft|set|show` yourself: they read Paul's profile.
- The `verification-extract` route (NS-149) lives in `packages/inbox/src/verify/model-pick.ts`.
  Use it only through `modelPick` and the catcher's `offerAssisted`: the model answers with an
  index into the candidates plain code found, never a code or link (VER-005), and the catcher
  checks the choice. Fixtures use placeholder codes (`111111`) and `example.com` links only. It is
  off by default (`enabled: true` turns it on); its fixtures are real recordings since NS-266.
- The `question-confirm` route (NS-137) lives in `packages/profile/src/question-confirm.ts`.
  Use it only through `confirmQuestion`: it runs only for a question `matchQuestion` left new as
  `below_threshold` or `ambiguous`, never one nearest a factual question, and the model answers
  with an index into candidates code chose (`confirmCandidates`), which code checks. It is off
  by default (`enabled: true` turns it on); its fixtures are real recordings since NS-266. A match it
  returns carries `confirmedBy: "model"`: a caller must never count it as reuse for the Gate's
  policy (`bank_exact` or `bank_high_confidence`), whatever its confidence.
- The `reply-draft` route (NS-166) lives in `packages/profile/src/reply/`. Call it only
  through `draftReply`, which asks only when `replyNeed` says a reply is due and keeps a draft
  only when `validateReplyDraft` passes: claims cite stories or atoms verbatim and add no
  commitment word, time, link or symbol, and framing is one of the fixed `framingSentences`.
  Keep the prompt's list of framing sentences and the code's the same (a test checks). It is off by default (`enabled: true`
  turns it on); its fixtures are real recordings since NS-266. Nothing it drafts is ever sent
  (ADR-0025).
- The `recruiter-extract` route (NS-167) lives in `packages/inbox/src/recruiter/`. Call it only
  through `extractRecruiterFacts`, which keeps only values `checkRecruiterFacts` finds in the
  email. It never grades: `gradeRecruiterMessage` in `packages/sources` does, in plain code. It
  is off by default (`enabled: true` turns it on); its fixtures are real recordings since NS-266.
- The `interview-brief-summary` route (NS-283 slice 5) lives in
  `packages/sources/src/research/brief-summary.ts`. Call it only through `summarizeBrief`, with a
  brief `checkInterviewBrief` already accepted, and show only the sentences `summaryProblems`
  passes: each cites lines that exist, and every number and name in it comes from those lines
  (or is the company's stored name). It is off by default (`enabled: true` turns it on); its one
  caller is the API's `POST /interviews/brief/summary` (slice 6), bound only while
  `INTERVIEW_BRIEF_SUMMARY=on`, on Paul's press only. Show each kept sentence only with the brief
  lines it cites beside it: the check proves names and numbers, not meaning. Its fixtures are
  real recordings since NS-480, on the mid tier.
- The `udemy-section-skills` route (NS-501) lives in `packages/profile/src/udemy-skills-route.ts`,
  its prompt in `prompts/udemy-section-skills/`. Call it only through `extractSectionSkills`
  (`apps/api/src/udemy-skills.ts`), which runs the plain rules first, adds the model's names
  through the same normalizing and cap, and falls back to the rules on any failure. Course and
  lecture titles stay inside its `untrustedBlock`. Since NS-513 its fixtures are real recordings
  and it runs on the small tier: Haiku passed 4/6, every case Opus's 3/6 passed (ADR-0076).
- The `cover-letter` route (NS-390) lives in `packages/profile/src/cover-letter/`. Call it only
  through `draftCoverLetter`, and use only a body `validateCoverLetter` passed, inside the frame
  `coverLetterParagraphs` builds in plain code. Never give the route the company, the role or
  Paul's name: they belong to the frame alone. It is off by default (`enabled: true` turns it on)
  and has no caller. Since NS-483 its prompt is v2 (follow-ups only when the evidence doesn't say
  what the person did), and its fixtures are real Opus recordings (6/6).
- The `outreach-draft` route (NS-538, OUT-004) lives in `packages/profile/src/outreach/`. Call
  it only through `draftOutreach`, and use only a draft `validateOutreachDraft` passed: one or two
  claims that cite stories or atoms verbatim (the answer-draft rules plus `claimWordFailures`),
  framing that is exactly one of the sentences `outreachFraming` built in plain code from the
  person and the job (a posting's title or company only when `plainPart` finds it plain), and
  exactly one of the fixed `ASKS`. It is off by default (`enabled: true` turns it on) and has no
  caller yet. It runs on `top` with hand-written fixtures (ADR-0016 item 8); a move to `mid`, which
  the issue asks for, follows ADR-0076 item 6 once Paul records it. Nothing it drafts is ever sent.
- The `profile-copy-draft` route (NS-558, GRD-003) lives in `packages/profile/src/profile-copy/`.
  It drafts a LinkedIn About section or a GitHub profile README. Call it only through
  `draftProfileCopy`, and use only a draft `validateProfileCopy` passed: every sentence cites
  stories or atoms verbatim (the answer-draft rules plus `claimWordFailures`), within its kind's
  sentence and word limits. Only Paul's own evidence, his saved roles (`focus`, which only orders
  the evidence) and his voice guide go in, never scanned page text. It is off by default
  (`enabled: true` turns it on). Its one caller is the API's `POST /profile/grade/draft`
  (`profile-copy.ts`, slice 2), bound only while `PROFILE_COPY_DRAFT=on` with a real Claude key,
  on Paul's press only; it answers the copy and a count of cited items, never the call's record,
  the evidence or the check's failures. It runs on `top` with hand-written fixtures (ADR-0016
  item 8). Nothing it drafts is stored or sent: Paul pastes it himself.
- The `form-map` route (NS-162 item 3, ADR-0034 item 3) lives in `packages/pipeline/src/form-map.ts`.
  Call it only through `modelPicks`. It answers menu indexes only (`formMenu`: descriptions,
  never a value), and its picks go through `mapPicks` (code's pick first) and then `checkFieldMap`,
  never straight into a package. It is off by default (`enabled: true` turns it on) and has no
  caller; its fixtures are real Opus recordings since NS-480 (Haiku failed its injection case).
- The `career-dna-preview` route (NS-540, ADR-0086) lives in
  `packages/profile/src/career-dna/preview-route.ts`. Use its output only through
  `previewFromExtract`, which keeps only verbatim quotes of four words or more, once each, scored
  from the quote alone, into the fixed-name `PreviewView`. Its prompt (v2) asks for at most ten
  bullets and their tools. It runs for strangers, so it opts out of thinking, fallbacks and
  retries (`thinking: "off"` maps per model in `request.ts`). It has no caller yet; part 2's public
  endpoint is its one. Its fixtures are Paul's real recordings (6/6, about $0.0065 a report).
  Its gateway (NS-540 part 2b-ii-b) must be its own: `createLlmGateway`'s `dependency`, a breaker
  key other than `anthropic`, and a budget of the route cap alone (`dailyUsd` and `monthlyUsd`
  null), never Paul's `llmBudget`, so strangers never open his breaker or touch his caps.
- A new route with no real recordings gets hand-written fixtures (ADR-0016 item 8). Write the
  expected outputs to `evals/<route>/handwritten.jsonl` and run
  `node evals/dist/handwrite-bin.js <route>` (after building `evals`). Each fixture is marked
  `handWritten` and has its real request key. The baseline is provisional until Paul runs
  `--record` and `--live --update-baseline`.
- The `mail-classify` route (NS-113) lives in `packages/inbox`. Never run any `funnel` command
  yourself: they read Paul's real Gmail and print his real applications.

- Call the model only through `createLlmGateway(...).call(route, input)`. Handle every
  `LlmOutcome` kind (`Ok`, `Refused`, `Truncated`, `InvalidOutput`). Let `LlmTransportError`
  throw so Temporal retries it. Put the `CallRecord` in the domain event.
- In a CLI or service, pass the gateway a `guard` wired to the stored kill switches and breakers
  (NS-174), as the funnel and sources CLIs do. Let its `HeldBack` throw, like a transport error:
  the call never went out, and it is retryable.
- Wrap untrusted text with `untrustedBlock(kind, text)` in the route's volatile part.
- Only `packages/llm` imports `@anthropic-ai/sdk`. Agents call the gateway, never the SDK.
- Job embeddings (NS-129, ADR-0033) go only through `createEmbedClient` (`src/embed/`): OpenAI,
  one endpoint, plain `fetch`, behind `agent:job-embed`, the `openai` breaker and the spend cap,
  off unless on (Paul's stored `job_embeddings`, else `JOB_EMBEDDINGS=on`; NS-319 slice 5,
  `embeddingSettings`), and never without a key and a threshold. Send it only `embeddingText(job)` (`packages/sources`): employer
  text, never anything of Paul's. A new field there needs ADR-0033 amended. An embedding only
  suggests a duplicate; `findDuplicate` stays the only merge. Its one caller is the `jobs` CLI's
  `embedPass` (slice 3), wired in `bin.ts` with the stored guard and spend meter; never turn
  `JOB_EMBEDDINGS` on in tests or call the client without a `JOB_DUPLICATE_THRESHOLD`.
- Default model `claude-opus-5-5` with adaptive thinking and an explicit `effort` per route.
  A route strangers can call may opt out (ADR-0086, NS-540): `thinking: "off"`,
  `serverFallback: false` and `retries: 0` on the `Route`, so one call has a fixed price. Only the
  public preview's route does; never set them on a route to save money on Paul's own work.
  A cheaper tier needs an eval result and an amendment to ADR-0006.
  Since NS-475 (ADR-0076, Accepted) a route may name a `tier` (`small`, `mid`, `top`;
  `MODEL_TIERS`), read only through `modelOf`. A route leaves `top` only once its eval is
  re-recorded on the new tier and the move is recorded in ADR-0076. Since NS-480 five routes are
  on `small` (six since NS-513 moved udemy-section-skills) and five on `mid` (six since NS-506
  moved cover-letter); mail-classify, form-map,
  reply-draft and story-draft stayed on `top`
  (ADR-0076 "Moves"). A test pins each registered route's model. The small tier (Haiku 5.5) gets no server-side `fallbacks` (`hasServerFallback`), and
  every tier's model must have a price in `pricing.ts`.
- Every agent result is a structured output validated with its Zod schema on arrival. Check
  `stop_reason` (including `refusal`) before reading content.
- Prompts are versioned files (`prompts/<route>/vN.md`), never edited in place once committed. Stamp prompt version and
  model on every output.
- Stable prefix first for caching: system prompt, then profile-graph summary, then voice guide,
  then the volatile job or email.
- Untrusted text (JDs, emails, web pages) goes in clearly delimited data blocks, and agents that
  read it get no side-effect tools.
- Generated claims cite atom or story IDs; the provenance validator is plain code and runs after
  every generation.
- Meter tokens, cache hits, cost and latency per call (OBV-003). Respect the budget caps (RES-009):
  give every new route a deliberate `priority` (ADR-0021; default `normal`), and pass the gateway
  a `budget` (`loadLlmBudget` and `dbSpendMeter`) in every CLI or service, like the guard. Let a
  `HeldBack` by `budget` throw: the call never went out and is retryable.
  Since NS-362 a route may have its own daily cap (`LLM_ROUTE_DAILY_CAPS_USD`, read by
  `loadLlmBudget`); pass the setting wherever the global caps are read, and use `spendHold` for any
  new metered client so the route caps apply there too.
- Tests use recorded fixtures, never a real model. Evals are the only place real model calls run,
  and only on purpose (they cost money).
- A prompt or model change needs Paul's `eval <route> --live` run. Commit the new
  `baseline.json`, re-record the fixtures with `--record`, and paste the output in the PR. CI only
  replays. Since NS-362 a baseline also holds the run's tokens and cost, and the gate fails a
  replay that rose more than `COST_RISE_LIMIT` (25 %) above them: a prompt that costs much more is
  a decision for Paul's re-baseline, never one to slip through. Never raise the limit to get green.
  Re-baseline with `--record --update-baseline`, so the baseline and the replayed fixtures come
  from one run.
- Recorded fixtures are public. Record only synthetic inputs, and keep real-mail cases in
  `evals/**/private/`. A route's eval reads only `<route>/cases.jsonl` and writes fixtures to the
  public `<route>/fixtures/`. Never put a real-mail case there or run `--record` on one. The one
  private measure, `eval agreement recruiter-grade` (NS-238 item 4), reads and records only under
  `evals/recruiter-extract/private/` and prints ids and letters, never an email's text. Keep any
  new private measure the same way. The duplicate threshold's report, `eval dupes` (NS-284),
  embeds only its synthetic pair set (`evals/job-embed/`), so its recorded vectors are public;
  never add a real job to that set.

NS-582. coursework-skills and course-section-skills v1 use the small tier. Both replay 6/6 on Haiku and Opus. Keep learner identity, course names and document text out of prompts. No model use for CSV parsing or credential reads.
