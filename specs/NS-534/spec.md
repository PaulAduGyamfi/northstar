# NS-534: Keep what `pnpm start` prints to what a person can act on

Status: approved (Paul asked for it on 2026-12-18)
Requirements: OBS-001, NFR-SEC-004 (nothing personal in logs)
Rules that apply: `.claude/rules/worker.md`, NS-295 slice 2 (quiet, labelled output)

## Why
A real start printed about 250 lines, and almost none could be acted on: Temporal's bundler report,
and one wrong setting printed as six stack dumps that never named the setting.

## Behavior
- Temporal's SDK logs through the worker's own one-line JSON, so the launcher sorts it by level.
  Start-up reports are info and stay out of `pnpm start`.
- A failed background task is one line with the task's name and the error's class, and the setting
  to check when a wrong setting caused it. An error's own message is kept only when our activities
  worded it.
- The same problem (same words, cause and workflow) is printed once an hour. The next time says
  how many were left out.
- The web app's report that the server isn't answering is one line, without its dump.
- Node's deprecation notices about a library's code are left out.

## Acceptance criteria
- [ ] The lines of Paul's log that repeat or can't be acted on are gone, by test.
- [ ] A wrong `RECRUITER_EXTRACT` reads "check the setting RECRUITER_EXTRACT", never its value.
- [ ] A different problem is still shown at once.

## Failure modes
A failed task still retries and still becomes an item in the app; only its printing changes. An
unknown plain line is always shown.

## Observability
No event changes. The failed Google read's span status names the setting instead of the error class.

## Out of scope
Logs kept in files, Docker's own logs, and Temporal's native (Rust) warnings.

## Open questions
None.
