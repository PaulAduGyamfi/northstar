# NS-517: Record the tier moves in ADR-0076 and accept ADR-0080's armed window

Status: done
Issue: #1304 (parent #1257). NS-517 is also used by the sponsorship-question branch `ns-517`, which owns `specs/NS-517/spec.md`.
Requirements: RES-009 (spend per application), NFR-SEC-004 (the extension token)
Rules that apply: ADR-0016 (agents edit accepted records only on a decision recorded for them),
ADR-0076, ADR-0080, `.claude/rules/llm.md`

## Why
Paul delegated the pending ADR bookkeeping to the orchestrator (2026-12-18, "you do it"), which
decided the items below. Three PRs proposed ADR-0076 "Moves" text that nobody pasted, and ADR-0080
waits on a choice. Docs only: no code changes.

## Behavior
1. **ADR-0076 "Moves".**
   - Add the text proposed in #1279 (`mail-classify` stays on Opus after 43 cases), #1281
     (`cover-letter` to `mid` on prompt v2) and #1298 (`udemy-section-skills` to `small`).
   - The v1 `cover-letter` row stays for history, and a v2 row is added.
   - The stale sentence keeping cover-letter's hand-written 6/6 "until Paul decides" gets a note
     that NS-483's v2 recorded 6/6 on Opus and NS-506 then recorded 6/6 on Sonnet.
   - The "Cost per case" list gains `cover-letter` and `udemy-section-skills`.
2. **ADR-0080: Accepted, option 1 (the armed window).**
   - The status names the decision and who made it: Paul, in this ticket's session on 2026-12-18
     ("Accept option 1"). Auto mode refused the edit while the only source was the orchestrator's
     relay, so the record waited for his own word.
   - A short note says why option 2 was rejected: token-only matching on by-hand and Copilot pages would hand
     Paul's whole stored form profile to anyone with the token and a page address, with no
     approval for that application.
   - Options 3 and 4 are not taken.
   - "Decision (proposed)" becomes "Decision".
3. **"Amended by" lines.** ADR-0019, ADR-0029, ADR-0030 and ADR-0048 name ADR-0080 (option 1)
   and the part it changes.
4. **The Udemy eval's allowed names stay as they are.**
5. **ADR-0081: Accepted as written** (Paul in this ticket's session, 2026-12-18: "Accept ADR-0081"):
   the Publish Gateway for the Career DNA share card, outside `packages/gateways`. ADR-0002 gains
   an "Amended by: ADR-0081" line for its items 3 and 4. ADR-0080 doesn't amend ADR-0002, so it
   isn't named there.

## Acceptance criteria
- [x] ADR-0076 holds the three PRs' text and no stale cover-letter line.
- [x] ADR-0080 reads Accepted, option 1, with the reason option 2 was rejected.
- [x] The four ADRs name ADR-0080 in "Amended by".
- [x] ADR-0081 reads Accepted, and ADR-0002 names it in "Amended by".
- [x] `scripts/check-personal-data.sh` passes on every changed file.

## Out of scope
Building ADR-0080 (the arm endpoint, the switch and its migration, the extension change), and
rewriting `.claude/rules/extension.md`'s token rule: that lands with the code's PR, as ADR-0080
says.
