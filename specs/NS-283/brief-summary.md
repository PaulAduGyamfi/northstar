# NS-283 slice 5: the interview brief's model summary, off by default

Status: slice 5 merged (#785); slice 6, the caller, in progress
Requirements: CAL-005, NFR-SEC-004
Rules that apply: ADR-0004, ADR-0006, ADR-0016 item 8, ADR-0021, `.claude/rules/llm.md`

## Why
The brief (slices 1–3) is a checked list of lines: the role, what the company says about itself,
its other open roles, its stack, the must-haves Paul's proof matches and the gaps. A short summary
in plain sentences makes it quicker to read before an interview. A model writes that well, but the
brief's lines come from job postings and the company's own site, which are untrusted text, and the
summary must not say anything the lines don't.

## Behavior
A new route, `interview-brief-summary`, in `packages/sources/src/research/brief-summary.ts`:
- **Input:** the company's name and the checked brief's lines (section and text), numbered. The
  whole block is wrapped as untrusted data (`untrustedBlock("brief", …)`): posting and site text
  can hold instructions, which the prompt says to ignore.
- **Output:** at most 4 sentences, each with the numbers of the lines it rests on.
- **Code decides** (`summaryProblems`, plain code, ADR-0004): a sentence is kept only when
  - it cites at least one line, and only lines that exist;
  - it is quotable (no hidden or joining characters) and holds no line break, email address or
    link (a scheme such as "https:" or "ftp://", "www.", or a domain-shaped word no cited line holds);
  - every number in it (digits, or a number word: "three", "forty-two", "thousands", "third",
    "twice") appears in a cited line, and an amount with a currency or percent sign ("$200",
    "38%") is written the same way there;
  - every name in it (a word with a capital letter, other than an ordinary sentence opener)
    appears, spelled the same way, in a cited line.
- `summarizeBrief({ gateway, enabled })` is off unless the caller passes `enabled: true`. With no
  lines, or a line or company name a checked brief can't hold (a hidden character or a line break,
  which could fake a numbered row in the block), it makes no call. It handles each gateway outcome (`Refused`, `Truncated`,
  `InvalidOutput`, `Ok`), keeps the sentences that pass and counts the rest as dropped. A transport
  error or `HeldBack` throws, as for every route.
- The route goes through the gateway, so it sits behind its `agent:interview-brief-summary`
  switch, the `anthropic` breaker and the spend cap (priority `normal`).
- No caller yet: showing it on `/interviews` is a later slice, once Paul records real fixtures.

## Acceptance criteria
- [ ] Prompt `interview-brief-summary/v1.md`, locked in `prompts.lock.json`.
- [ ] Route, output schema, `summaryProblems` and `summarizeBrief` in `packages/sources`, exported.
- [ ] Tests: a backed summary passes; an uncited sentence, an unknown line, a number or number
  word not in the cited lines, a name not in them (also a sentence-opening name), a link and a
  hidden character are each refused; off makes no call; each outcome kind maps; the block is
  wrapped as untrusted.
- [ ] Eval set `evals/interview-brief-summary/` (synthetic cases, including an instruction planted
  in a posting line), registered in `evals/src/routes.ts`, with hand-written fixtures and a
  provisional baseline (ADR-0016 item 8).
- [ ] The route has words for Status (`ROUTES` in `packages/domain` and its web copy).
- [ ] AGENTS.md and `.claude/rules/llm.md` describe it.
- [ ] No migration, no dependency.

## Failure modes
The model refuses, is cut off or answers off-schema: `failed` with the reason, nothing shown. A
sentence the check refuses is dropped and counted. The switch, breaker or spend cap holding the
call back throws `HeldBack`, so a caller can retry later.

## Observability
The gateway's `llm.call` span and call record, as for every route. No event: nothing is stored.

## Known limit (before any caller ships)
The check matches words, not quotes, so it proves a sentence's names and numbers come from the
lines it cites, not that the sentence means what those lines mean. A model could join backed words
into a new claim, a claim planted in a cited posting line passes when cited, all-lowercase names
aren't checked, and a judgment with no name or number ("pays well") isn't caught. The prompt
forbids these and the eval's `forbidden` words test them. The slice that adds a caller decides
how to close this: show each sentence's cited lines beside it, or tighten the check toward
verbatim quotes as answer drafting does.

## Out of scope
A caller, the page, and storing a summary. Real recordings (Paul's `--record` and `--live`).

## Slice 6: the caller (2026-12-10, agent 3, branch `ns-283-summary-caller`)

The orchestrator assigned it on 2026-12-10: a caller for `summarizeBrief`, behind its own
off-by-default setting and its switch, breaker and spend cap, shown on the interview brief page
when it's on. No migration. Paul's real recordings stay on #810.

### Behavior
- **The setting:** `INTERVIEW_BRIEF_SUMMARY` in the apps' settings file, `on` or `off` (default
  off), read once by `loadBriefSummary` in `apps/api/src/config.ts`; any other value stops the API
  naming it, never its value. It is a settings-file value, not one of the app's feature settings:
  those are listed in a database CHECK (`FEATURE_KEYS`), and adding one needs a migration this
  slice doesn't take. Its switch in Settings can come later with one.
- **The endpoint:** `POST /interviews/brief/summary` (session only, `{ detectionId }`), served only
  while the setting is on. It builds the same checked brief as `GET /interviews/brief` (the
  stored postings, no site read, nothing saved), then calls `summarizeBrief` with the company's
  stored name and the lines in order, through the API's gateway, so behind the
  `agent:interview-brief-summary` switch, the `anthropic` breaker and the spend cap. One at a
  time in the process (`409 busy`). It answers each kept sentence's text and the text of the
  lines it cites, exactly as the model saw them (the security review: numbers matched to the
  page's own brief went wrong after a website read, which adds lines), how many sentences were
  dropped, or why there is none (`no_lines`,
  `unchecked_lines`, `refused`, `truncated`, `invalid_output`). A held-back call is
  `503 paused`; any other throw `503 unavailable`. Nothing is stored and no event is written: the
  gateway's call record and `llm.call` span are its trace, as for every route.
- **`GET /interviews/brief`** adds `canSummarize` (the setting is on and a real Claude key is
  set), so the page offers the button only when it can work.
- **What it summarizes:** the brief from stored postings only. A website read isn't stored (only
  its hash is), so a summary pressed after one still covers the postings' lines, and the page
  says so ("from the job postings in the brief").
- **The page:** an open brief has "Summarize it" (never `.primary`) when `canSummarize`. Only when
  Paul presses it, the page posts and shows each sentence with, right under it, the brief lines it
  cites, word for word. This closes the known limit above the first way it offered: the check
  proves names and numbers come from the cited lines, and the cited lines beside each sentence let
  Paul see the rest. A sentence with no cited line isn't shown. Every answer is
  worded by `summaryView` and `summaryProblem` (`src/interview-brief.ts`), never a code.

### Acceptance criteria (slice 6)
- [x] `loadBriefSummary` reads `INTERVIEW_BRIEF_SUMMARY` (default off; a bad value is refused by
  name).
- [ ] Remaining: list it in the settings example file's Apps part. The guard hook refuses any
  shell command naming that file, so agents can't stage it (the orchestrator, 2026-12-10: Paul
  adds it). Until then this spec and AGENTS.md document it.
- [x] `POST /interviews/brief/summary` exists only while on; it answers kept sentences with the
  text of the lines each cites, a skipped or failed reason, `503 paused` when held back, `409 busy` on a second
  press, and the brief's own refusals (`not_found`, `not_confirmed`, `no_job`, `brief_unchecked`).
- [x] `GET /interviews/brief` answers `canSummarize`.
- [x] The brief preview offers "Summarize it" only when `canSummarize`, and shows each sentence
  with its cited lines.
- [x] Tests for each of these; plain words and readability pass.
- [x] AGENTS.md, `.claude/rules/llm.md` and `.claude/rules/web.md` say it.
- [x] No migration, no dependency.
