# NS-283 slice 5: the interview brief's model summary, off by default

Status: in progress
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
  - it is quotable (no hidden or joining characters) and holds no link, email address or line break;
  - every number in it (digits, or a number word such as "three") appears in a cited line;
  - every name in it (a word with a capital letter, other than an ordinary sentence opener)
    appears, spelled the same way, in a cited line.
- `summarizeBrief({ gateway, enabled })` is off unless the caller passes `enabled: true`. With no
  lines it makes no call. It handles each gateway outcome (`Refused`, `Truncated`,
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

## Out of scope
A caller, the page, and storing a summary. Real recordings (Paul's `--record` and `--live`).
