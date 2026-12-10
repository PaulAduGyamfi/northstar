# NS-414: a Your results card on Activity that shows Northstar is working

Status: built
Requirements: DSH-002, DSH-004, DX-003
Rules that apply: `.claude/rules/web.md`, `.claude/rules/db.md`, `.claude/rules/tests.md`
Issue: #984 (Parent: #794)

## Why
Paul wants to see that Northstar is working (relayed by the orchestrating session): how many
applications went out, how many it sent by itself, about how much time that saved, and whether
companies are writing back, by job site and by which resume went out, with one clear next step.

## Behavior
Activity has a "Your results" section after "Your applications". It says:
- how many applications went out this week (since Monday, UTC), how many of those Northstar sent
  (Paul's approval or his rule) and how many his rule sent with no click;
- about how much time Northstar saved so far, always said as an estimate with its figure
  (`MINUTES_PER_APPLICATION`, 20 minutes for each application Northstar sent; applying by hand
  doesn't count);
- for each job site, then for each resume (made for the job, reworded by Claude and checked, or
  answers Paul edited before approving), how many heard back and how many were asked to
  interview, each with its count and, from 20 on (`MIN_SAMPLE`), its percentage and range
  (Wilson); below that "too few yet for a percentage";
- one next step: find jobs before anything was sent, the queue when nothing went out this week,
  "Send applications for me" when no rule is on, else every number on the metrics page.

It is built from `readApplicationHistories` and `results` (`packages/domain`,
`pipeline-metrics.ts`), with no new data and no migration. The histories now also carry each
application's newest `submittedVia` and the resume its newest stored package sends (edited when an
`approval_edit` names that package's request, reworded when its resume PDF is a tailored version
with `rewordedFrom`, else tailored). The API's `GET /pipeline/results` (session only) serves it.

## Acceptance criteria
- [x] `results` counts this week's applications, those Northstar sent and those a rule sent
  (`pipeline-metrics.test.ts`).
- [x] The time saved counts only applications Northstar sent, at the fixed figure.
- [x] Rates by job site and by resume use `rate` (Wilson, `MIN_SAMPLE`); an application with no
  package has no resume row.
- [x] `readApplicationHistories` gives `submittedVia` and the resume variant from stored rows
  (`pipeline-histories.test.ts`: tailored, reworded, edited).
- [x] `GET /pipeline/results` refuses without a session and answers 503 without the reason
  (`pipeline.test.ts`).
- [x] The words are tested (`results.test.ts`) and pass the repo-wide plain-words and
  readability scan (`plain-words.test.ts`, which reads `src/results.ts`).

## Failure modes
- The histories can't be read: the API answers 503 and the section says "Your results can't be
  read right now" with Try again; the rest of Activity renders as before.
- "Send applications for me" can't be read: the next step never suggests the rule.

## Observability
Read-only. `db.pipeline.histories` keeps its span; no new event.

## Out of scope
- A measured time saved (the figure is a fixed estimate).
- Rates by Paul's own edits of a resume (no such edit exists; "edited" means the package's answers).

## Open questions
- Is 20 minutes per application the right figure? It is one constant to change.
- An approved package Paul edited counts under "Answers you edited", even when its resume was
  reworded too: what went out was then his. The list is headed "by what was sent" for that reason.
- An application Paul finished himself after a handoff counts in this week's "sent" but not in the
  time saved, since he did the sending.
