# NS-315: Docs name screens as the app does

Status: in review
Requirements: UX-013; issue #551, parent #493

## Why
NS-292 (#512, #502) renamed things on screen:
- "Stuck work" is now "Needs your attention".
- The Health page is now **Status** (More → Status).
- "Model spend" is now "AI help costs".
- The kill-switch card is now "Pause or resume".
- The Queue tab is labelled **To approve**.

The docs still used some of the old names, so someone following them looked for headings that
aren't there.

## Behavior
Docs only:
- The README, the runbook, AGENTS.md and `.claude/rules/web.md` use the on-screen names wherever
  they tell a person where to look.
- Code names (`/health`, `src/dead-letters.ts`, "the Queue" as a concept) stay where they describe
  code. A renamed card's old name is kept once, as history.

## Acceptance criteria
- [x] No doc tells a person to look for "Stuck work", "the Health page" or "Model spend".
- [x] The runbook says **To approve** where it means the tab.
- [x] `setup-guide.test.ts` still passes: the runbook's headings are unchanged.

## Out of scope
Any code or on-screen wording.
