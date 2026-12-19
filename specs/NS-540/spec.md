# NS-540: Public Career DNA preview from an uploaded resume, off by default

Status: ADR-0086 accepted by Paul (2026-12-18); part 0 merged (#1365); part 1 in progress
Requirements: DNA-010, NFR-SEC-004, NFR-SEC-005
Rules that apply: ADR-0086 (Accepted), ADR-0081, ADR-0044, ADR-0076, ADR-0065, `.claude/rules/api.md`,
`.claude/rules/web.md`

## Why
DNA-010 asks for a free public Career DNA as a way into Northstar: anyone uploads a resume and
sees their own report. The requirement says it needs an ADR on retention and deletion, abuse, cost
per report and consent before it is built. `.claude/rules/api.md` allows no other public endpoint
without amending ADR-0081. So this ticket starts with that record.

## Parts (PRs of about 300 lines)
0. **The decision record**: `docs/adr/0086-public-career-dna-preview.md`, Proposed. Nothing is
   built until Paul accepts it (a `needs:paul` step on #1362).
1. **1a (offline):** the route opt-outs in `packages/llm` (`thinking: "off"`,
   `serverFallback: false`, `retries: 0`), the domain's `PreviewView` with its own footer, and
   `previewFromExtract` / `capPreviewText` in `packages/profile` (provenance first, then the rubric;
   writes nothing, reads nothing of Paul's).
   **1b (needs Paul's live run):** the `career-dna-preview` route, its prompt copy and lock, its
   synthetic eval cases, then Paul runs `eval career-dna-preview --record` and
   `--live --update-baseline`. That run is also the measured cost ADR-0086 requires.
2. The config switch, `POST /try/career-dna` in `apps/api/src/public-dna.ts` with its limits and
   parse worker, the one public POST in `server.ts`, and the auth tests amended as ADR-0086 item 2
   says. No migration: pausing uses `agent:career-dna-preview`.
3. The web page `/try/career-dna`: consent, upload, the card, and the waitlist link.

## Acceptance criteria (part 0)
- [x] ADR-0086 covers retention and deletion, abuse, cost per report (with the estimate method) and
  consent, and names what it amends (ADR-0081 item 6).
- [x] The record says what the first build leaves out (the market gap, GitHub, LinkedIn exports,
  DNA-009) and why.
- [x] Both reviewers' findings are folded in: the parse worker, Paul's caps untouched, admission
  before the body is read, the real cost ceiling, the `server.ts` and auth-test changes, the
  preview's own footer, provenance.

## Acceptance criteria (part 1a)
- [x] `buildRequest` turns thinking off, sends no fallbacks and `maxRetries: 0` only for a route
  that opts out; every other route's request bytes are unchanged. (1b: "off" is `between_tools`
  on Sonnet 5.5, `disabled` on Haiku 5.5, refused on Opus 5.5 and above effort `high`.)
- [x] `PreviewView` is strict: fixed archetype and dimension names, bands, and its own footer.
- [x] `previewFromExtract` drops any atom that fails `validateProvenance` before the rubric, and
  refuses when none survives; nothing from the resume reaches the view.
- [x] `capPreviewText` cuts to 8,000 UTF-8 bytes without splitting a character.

## Acceptance criteria (part 1b)
- [x] `career-dna-preview` route: mid tier, text capped at 8,000 bytes, thinking off
  (`between_tools` on Sonnet 5.5), no fallback, no retries, 2,000 output tokens, low priority.
- [x] Prompt v2 asks for at most ten verbatim bullets and their tools; `PreviewExtract` holds no
  more, and its grader passes a case only when every atom survives the preview's checks.
- [x] Paul's live run of v2: 6/6 synthetic cases, none cut off, about $0.0065 a report (recorded
  in ADR-0086 with v1's run).
- [x] An eval's API failure names its HTTP status.

## Out of scope
Accounts for other people (Q-02), a public origin (Q-10), a market-gap job store, GitHub by
username.

## Open questions
Listed in ADR-0086: Q-02 first or not, provider retention, measured cost, the client address
behind a proxy.
