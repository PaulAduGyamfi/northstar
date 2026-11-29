# NS-301: Polish the Pipeline, Inbox, Jobs and Grow screens for a first-time user

Status: in progress (slice 1 merged, slice 2 in review, slice 3 built)
Requirements: UX-013, UX-014, UX-020, UX-032; issue #519, parent #493
Rules that apply: `.claude/rules/web.md` (shell, plain words, phone width), ADR-0009 (tokens)

## Why
Paul: "it needs to be easy to use. it should be made for a nontechnical person, so no jargon
that they question the meaning of and no clutter." NS-292 (#494) built the shell, navigation,
states, plain words and phone width. These four screens are the ones a newcomer opens early, and
they still read like tools for someone who knows the system.

## Behavior
On each of Pipeline (board, table, metrics, detail), Inbox, Jobs and Grow:
- An empty state says what will appear on the page and what to do next.
- One main action stands out (`.primary`); the rest are secondary.
- Nothing internal shows: no ids, codes or counts a newcomer can't read. Anything still useful
  sits behind "Show details".
- Only the shell's tokens and states are used, and nothing scrolls sideways at 390 or 320 wide.

## Acceptance criteria
- [ ] Each page's empty state is worded by a tested helper in its `src/*.ts`.
- [ ] Each page has at most one `.primary` action (a test reads the page files): one where there
  is a clear next step, none where there is nothing to do (metrics with data).
- [ ] The banned-word, shell and phone tests still pass; no assertion is loosened.
- [ ] Before/after screenshots at 1280 and 390, and an old/new wording table, in each PR.

## Slices (one PR each, under ~300 lines)
1. Pipeline: board, table, metrics, detail.
2. Inbox.
3. Jobs and Grow.

## Failure modes
Unchanged: every page keeps its `CantReach` line when the API doesn't answer.

## Observability
None: wording and layout only, no new action or call.

## Out of scope
Today, the Queue, approvals and `AppShell` (#498); `/settings/*` and `src/setup.ts` (#508); any
API or database change.

## Open questions
None.
