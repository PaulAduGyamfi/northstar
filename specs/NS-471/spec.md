# NS-471: Cut AGENTS.md to its rules and move the history out

Status: done
Requirements: none (repo hygiene; parent #1191, SaaS Phase 1)
Rules that apply: ADR-0016 (autonomous lane), AGENTS.md "Keep this file current", `.claude/rules/*.md`

## Why
AGENTS.md is about 5,000 lines and 455 KB. Every agent loads it each session, which costs tokens
and buries the rules under per-ticket history ("Since NS-… …").

## Behavior
- AGENTS.md keeps only the rules: what Northstar is, the layout (one line per package or app),
  the main commands, stack, product rules, code style, tests, secrets, git, the autonomous lane,
  the never-list and stop-and-ask, plus a short list of code boundaries and feature rules that
  constrain behaviour.
- The per-ticket history moves unchanged, word for word, into `docs/history/<area>.md`, one file
  per package, app or area. The full command table moves unchanged to `docs/history/commands.md`.
  The free-standing ticket sections move unchanged to `docs/history/tickets.md`.
- AGENTS.md says where history lives. Short single-ticket rules that no longer fit there are
  collected in `.claude/rules/ticket-rules.md`, loaded for any code under `apps/` or `packages/`.

## Acceptance criteria
- [x] `wc -c AGENTS.md` is under 20,000 and `wc -l AGENTS.md` under 300.
- [x] Every line removed from AGENTS.md appears verbatim in a `docs/history/` file (checked by a
      script run in the PR: the multiset of removed lines is contained in the history files).
- [x] CLAUDE.md and `.claude/rules/*.md` pointers still resolve. Hooks and settings untouched.
- [x] `pre-commit`-style personal-data check and the repo's checks still pass.

## Failure modes
Docs only. A rule lost in the move would be the risk; rules that constrain behaviour stay in
AGENTS.md (summarised where the original sat inside a long history paragraph) and the original
words stay in the history files.

## Observability
None (docs only).

## Out of scope
Rewording the history, deleting anything, changing hooks, settings, `.github/` or code.

## Open questions
None.
