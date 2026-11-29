# NS-307: Make every "setup guide shows how" pointer true

Status: in progress (spec)
Requirements: UX-013; issue #536, parent #493
Rules that apply: `.claude/rules/web.md` (plain words), `docs/runbooks/beta.md` (Paul's routine)

## Why
Pages tell a first-time user "the setup guide shows how", but `docs/runbooks/beta.md` has no step
for some of what they point at: checking the inbox, checking the calendar for interviews, adding
growth skills and planning the week, and possibly turning on notifications and the two "turn off"
switches Stuck work names. A pointer to nothing is worse than none. Found while reviewing NS-301
(#519) and NS-302 (#526).

## Behavior
- The runbook gains short, plain steps for each topic a page points to: one sentence on what it
  does, the exact command, and what you'll see. A topic that can't be explained simply loses its
  pointer instead, and the page says what is true without it.
- Interviews' empty state points to the guide like the others once the calendar step exists.
- Every page string that mentions the setup guide names its topic, and a test checks that the
  runbook has a heading for that topic, so a new pointer can't drift again.

## Acceptance criteria
- [ ] Each "setup guide" string in `apps/web/src` names a topic the runbook has a heading for (a
  test reads both).
- [ ] The runbook's new steps use the exact commands from AGENTS.md's table, and say what you'll
  see, in plain words.
- [ ] The banned-word, shell and phone tests still pass; no assertion is loosened.

## Failure modes
None new: wording and a doc only.

## Observability
None: no new action or call.

## Out of scope
Today, the Queue, approvals and `AppShell` (#498); `/settings/*` and `src/setup.ts` (#508); any
API, database or harness change.

## Open questions
None.
