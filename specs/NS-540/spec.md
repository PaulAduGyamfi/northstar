# NS-540: Public Career DNA preview from an uploaded resume, off by default

Status: part 0 (the decision record) in review; the build waits for Paul's acceptance of ADR-0084
Requirements: DNA-010, NFR-SEC-004, NFR-SEC-005
Rules that apply: ADR-0084 (Proposed), ADR-0081, ADR-0044, ADR-0076, ADR-0065, `.claude/rules/api.md`,
`.claude/rules/web.md`

## Why
DNA-010 asks for a free public Career DNA as a way into Northstar: anyone uploads a resume and
sees their own report. The requirement says it needs an ADR on retention and deletion, abuse, cost
per report and consent before it is built. `.claude/rules/api.md` allows no other public endpoint
without amending ADR-0081. So this ticket starts with that record.

## Parts (PRs of about 300 lines)
0. **The decision record**: `docs/adr/0084-public-career-dna-preview.md`, Proposed. Nothing is
   built until Paul accepts it (a `needs:paul` step on #1362).
1. After acceptance: the `career-dna-preview` route and an extraction that writes nothing
   (`packages/profile`), with its eval run and measured cost.
2. The config switch, `POST /try/career-dna` in `apps/api/src/public-dna.ts` with its limits and
   parse worker, the one public POST in `server.ts`, and the auth tests amended as ADR-0084 item 2
   says. No migration: pausing uses `agent:career-dna-preview`.
3. The web page `/try/career-dna`: consent, upload, the card, and the waitlist link.

## Acceptance criteria (part 0)
- [x] ADR-0084 covers retention and deletion, abuse, cost per report (with the estimate method) and
  consent, and names what it amends (ADR-0081 item 6).
- [x] The record says what the first build leaves out (the market gap, GitHub, LinkedIn exports,
  DNA-009) and why.
- [x] Both reviewers' findings are folded in: the parse worker, Paul's caps untouched, admission
  before the body is read, the real cost ceiling, the `server.ts` and auth-test changes, the
  preview's own footer, provenance.

## Out of scope
Accounts for other people (Q-02), a public origin (Q-10), a market-gap job store, GitHub by
username.

## Open questions
Listed in ADR-0084: Q-02 first or not, provider retention, measured cost, the client address
behind a proxy.
