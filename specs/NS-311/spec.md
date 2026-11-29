# NS-311: Feed lines speak to you: no "Paul … his", no "profile graph"

Status: in progress
Issue: #543 (Parent: #493)
Requirements: OBS-002 (the feed), UX-033 (one voice), UX-020 (plain words)
Rules that apply: `.claude/rules/web.md` (plain words), `.claude/rules/db.md` (feed text comes only from `feedLine`), AGENTS.md

## Why
The beta walkthrough found Today's Activity mixing "You switched off …" with "Paul updated his
growth tracks". Event types with no feed template fall back to their stored `reason`, and many
of those reasons were written for the log, in the third person or with codes ("apply.submission
stopped after 1 attempt (timeout)", "You updated a profile setting (work_authorization)"). The
resume import line says "into the profile graph".

## Behavior
`packages/domain/src/feed.ts` gains a template for each of these types. Stored reasons,
payloads and codes don't change.

| type | line |
|---|---|
| growth.tracks_set | You updated your growth tracks |
| growth.touched | You worked on a growth track |
| growth.checked_in | You logged 45 minutes on a growth track (without a valid count: You logged time on a growth track) |
| growth.reviewed | You reviewed a week of growth time |
| independent_work.set | You updated your independent work |
| story.approved | You approved a story for your story bank |
| story.interview_abandoned | You skipped a resume line in the story interview |
| thesis.approved | You approved your positioning statement |
| answer.approved | You approved an answer to reuse on applications |
| profile.setting_set | You updated your answers for application forms |
| answer.factual_used | Answered an application question from your saved answers, for you to check |
| dead_letter.recorded | Northstar stopped after 3 tries at something it couldn't finish. It waits for you under Needs your attention on Status |
| profile.imported | Added your resume (or LinkedIn export, or personal site) to your profile |

The lines reuse names the app already uses: "Needs your attention" and "Status" (the Health
page) and "positioning statement" (`ROUTES` in part-names).

A test runs every templated type over an empty payload and the payloads above, and checks that
no line holds "Paul", " his ", "profile graph" or "atom".

## Acceptance criteria
- [ ] An exact-string test for each new template.
- [ ] The no-third-person test above.
- [ ] Stored reasons and payloads are unchanged (their db tests are untouched).

## Out of scope
- Rewording stored `reason`s in `packages/db`. They stay as the fallback for older clients and
  logs, and no screen shows them once a template exists.
- Lines that already read well (`growth.planned`, `voice.*`, `resume.*`, `mail.*`).
