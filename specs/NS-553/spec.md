# NS-553: Say in the terminal what the job site answered to a send

Status: built
Requirements: APPLY-006, APPLY-008, OBS-001
Rules that apply: ADR-0059, ADR-0088, ADR-0094 (Proposed), `.claude/rules/gateways.md`

## Why
An unclear send looks the same whether the site refused it or took it. Northstar already reads
Ashby's answer as a fixed code, but `pnpm start` hid that line, and no picture is kept after a check.

## Behavior
- For each press on Ashby, `pnpm start` prints one line: refused, an error, the form sent back,
  success reported, no answer seen, or no application seen going out. More than one request says so.
- For each press on a hosted Lever form it says whether Northstar saw the form go out.
- Every line says it isn't proof and to look for a receipt or email before applying again: a form can
  leave after the watching ends. The verdict, the handoff and Status don't change.
- The words come from fixed codes: never a URL, status, body or page text.
- The same answer to the next send is shown again, never counted as a repeat.

## Acceptance criteria
- [ ] Each code has its words, by test; an unknown code reads as "couldn't be read".
- [ ] The driver logs whether Lever's form went out, by test in a real browser.

## Failure modes
A send that Northstar doesn't recognize, or that leaves late, reads as "didn't see", never as "not
sent".

## Observability
One new info line, "Lever post-click form", with `posted` only.

## Out of scope
Showing the answer in the app.

## Open questions
None. ADR-0088 item 5 keeps the network signal to spans. Asked on 2026-12-19 whether the answer may
be shown, Paul said "whatever makes my application #1", which the agent read as a yes. ADR-0094
records the change, for Paul to accept.
