# NS-302: Polish the Career DNA, Interviews and Health screens for a first-time user

Status: in progress (spec)
Requirements: UX-013, UX-014, RES-013, OBS-002; issue #526, parent #493
Rules that apply: `.claude/rules/web.md` (shell, plain words, phone width), ADR-0009 (tokens)

## Why
Paul: "it needs to be easy to use. it should be made for a nontechnical person, so no jargon
that they question the meaning of and no clutter." NS-301 (#519) did this for Pipeline, Inbox,
Jobs and Grow. The rest of the "More" menu (Career DNA, Interviews and Health) still reads like a
tool for someone who knows the system. Health is the worst: kill switches, stuck work (dead
letters), model spend, worker pools and breakers, each by its internal name.

## Behavior
On each of Health, Career DNA and Interviews:
- Each item says what it means for the user ("Job search paused", "Something needs a retry"),
  not the subsystem, switch or breaker it comes from. The technical name and reason, where still
  useful, sit behind "Show details".
- An empty state says what will appear on the page and what to do next.
- At most one main action (`.primary`) per page; the rest are secondary.
- Nothing internal shows: no ids or codes.
- Only the shell's tokens and states are used, and nothing the page adds scrolls sideways at 390.

## Acceptance criteria
- [ ] Each page's empty state and each Health item's plain meaning come from tested helpers in its
  `src/*.ts`; an unknown subsystem or code never shows raw.
- [ ] Each page has at most one `.primary` action (`src/page-actions.test.ts` reads the page files).
- [ ] The banned-word, shell and phone tests still pass; no assertion is loosened.
- [ ] Before/after screenshots at 1280 and 390, and an old/new wording table, in each PR.

## Slices (one PR each, under ~300 lines)
1. Health: overall status, kill switches, stuck work, model spend, worker pools.
2. Career DNA and Interviews.

## Failure modes
Unchanged: every page keeps its `CantReach` line when the API doesn't answer. A kill-switch flip
and a stuck-work resolution keep their confirmations and API calls exactly as they are.

## Observability
None: wording and layout only, no new action or call.

## Out of scope
Today, the Queue, approvals and `AppShell` (#498); `/settings/*` and `src/setup.ts` (#508, #525);
any API or database change.

## Open questions
None.
