# NS-540: Public Career DNA preview from an uploaded resume, off by default

Status: ADR-0086 accepted by Paul (2026-12-18); parts 0 to 2b-ii merged (#1365 to #1482);
part 3 in progress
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
   says. No migration: pausing uses `agent:career-dna-preview`. Built as:
   **2a:** the endpoint, its admission and deadlines, unregistered (#1451).
   **2b-i:** the parse worker and the compression-bomb guard for a stranger's PDF.
   **2b-ii:** the preview's own gateway (its own breaker key and meter), Paul's sums leaving the
   route out, the `PUBLIC_CAREER_DNA` switch with its route-cap start check, and bin.ts wiring.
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

## Acceptance criteria (part 2a, #1451)
- [x] The one public POST is allowed by its fixed path, admitted by peer address before its body
  is read (429 and close), with the public headers on every status and fixed refusal codes.
- [x] 3 an hour per client (salted hash, IPv6 /64), 2 in flight, 200 a UTC day; 15 s to send the
  body and 60 s in all, or the place is freed. The kill switch answers 404 before any check.

## Acceptance criteria (part 2b-i)
- [x] A stranger's PDF is read with at most 5 pages (Paul's 20 unchanged), every page needing a
  text layer (no OCR), and its text cut to 8,000 UTF-8 bytes; a DOCX goes through the zip-bomb
  check and mammoth. Any failure is one refusal that names nothing.
- [x] Each parse runs in its own process, never the API's, under `prlimit`: data memory capped at
  512 MiB (it counts what pdf.js inflates and decodes outside V8's heap; in-process, a 1 MB PDF
  reached 2.2 GB, and a text pre-scan of the PDF was bypassed many ways), V8's heap at 256 MB, a
  CPU limit, a 5 s wall clock (SIGKILL), one at a time, an environment holding only `PATH`, stderr
  dropped, its answer re-checked (text within 8,000 bytes). No `prlimit`, no parse.
- [x] pdf.js runs with `useWasm: false` and `verbosity: 0`. The bundled pdf.js has no eval path
  and no `isEvalSupported` option (a test pins that); `useWasm` is its successor.
- [x] Paul's own PDF reading is unchanged (the same pdf.js call and limits).

## Acceptance criteria (part 2b-ii-a)
- [x] `createLlmGateway` takes an optional `dependency` (the breaker key, `anthropic` when unset),
  so the preview's gateway never opens the breaker Paul's routes share.
- [x] `readLlmSpend` leaves `STRANGER_ROUTES` (`career-dna-preview`) out of Paul's daily and
  monthly sums; the route's own spend is still recorded and read per route.
- [x] `PUBLIC_CAREER_DNA` is `on` or `off` (off when unset, anything else stops the API), and the
  API refuses to start with it on and no `career-dna-preview` cap in `LLM_ROUTE_DAILY_CAPS_USD`.
  This differs from ADR-0086 item 1's "any value but `on` reads as off" on purpose: like the other
  switches (`OUTREACH_DRAFT`, `INTERVIEW_BRIEF_SUMMARY`), a typo stops the API by name instead of
  passing unnoticed. Both readings keep a typo from ever reading as on.

## Acceptance criteria (part 2b-ii-b)
- [x] The preview's gateway is built in one place: `dependency` its own breaker key, and a budget
  of the route cap alone (`{ dailyUsd: null, monthlyUsd: null, routeDailyUsd:
  { "career-dna-preview": cap } }`), never Paul's `llmBudget`; a test shows it refuses a call once
  the route's spend today reaches the cap.
- [x] The endpoint is registered only while `PUBLIC_CAREER_DNA` is on, with one parser for the
  process and an exact copy of each upload's bytes; the new breaker has a plain name on Health.

## Acceptance criteria (part 3)
- [x] `/try/career-dna` is outside AppShell and reads no session; `NO_NAV` names it.
- [x] It says, before the upload, that the text goes to Claude once, that nothing is kept, that
  the report is words only, and that the resume should be the visitor's own; the box must be
  ticked.
- [x] The file is checked in the browser (PDF or Word, 2 MB), sent once, and the answer parsed
  strictly; every refusal reads in plain words, never a code; nothing goes to browser storage.
- [x] "Save it to a Northstar profile" links to the landing site's waitlist only when
  `NORTHSTAR_WAITLIST_URL` is an https origin.

## Out of scope
Accounts for other people (Q-02), a public origin (Q-10), a market-gap job store, GitHub by
username.

## Open questions
Listed in ADR-0086: Q-02 first or not, provider retention, measured cost, the client address
behind a proxy.
