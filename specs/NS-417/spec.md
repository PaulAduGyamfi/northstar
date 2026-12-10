# NS-417: removing a job frees its company, and Remove can be undone

Status: built (Paul chose "Put it back any time" on #993)
Requirements: UX-020
Rules that apply: `.claude/rules/db.md`, `.claude/rules/web.md`, `.claude/rules/tests.md`
Issue: #992 (Parent: #794)

## Why
Paul decided, through the orchestrating session, that removing a job from his queue should free the
same-company hold, and that Remove should have a "Put it back" undo.

## Behavior
1. **The hold.** `readJobsAtAppliedCompanies` and the queue's own company rule count open
   applications only. A removed application is `withdrawn`, which isn't open, so removing a job
   already frees its company. A test now goes through `removeFromQueue` to pin this. No code change.
2. **"Put it back".** Paul chose option 1 on #993 ("Put it back any time"), which changes the state
   machine test's "no way out" assertion with his OK. `withdrawn → queued` is allowed only by
   `user`, with reason code `put_back`, while the application's newest status move is his own
   `removed_by_you` removal (`putBackInQueue`, checked again in `transitionApplication`). Its
   closed package requests stay closed, so Northstar prepares it again from the start. Removal and
   put-back keys go by round, so a job can be removed and put back more than once. `isTerminal` is an
   explicit list (rejected, withdrawn), so every reader of open applications is unchanged.
   `POST /applications/put-back` serves it; the timeline and the job's detail say `canPutBack`, and
   "Put it back" shows right after a removal, in the Queue view and on both pages.

## Acceptance criteria
- [x] Removing a job through `removeFromQueue` frees its company: the other job at that company is
  no longer marked and is queued (`queue-read.test.ts`).
- [x] Put it back moves Paul's own removal back to queued, once per round, keeps the closed package
  closed, and refuses a job withdrawn another way, another actor or code, and a wrong key
  (`queue-actions.test.ts`).
- [x] `POST /applications/put-back` and `canPutBack` (`pipeline.test.ts`, `jobs.test.ts`).
- [x] The words and when the button shows (`queue-actions.test.ts`, `job-page.test.ts`).

- [x] A put-back first closes what a stopped removal left open, refuses a closed posting, and names
  a new preparation run (`queue-actions.test.ts`).

## Failure modes
- The put-back read fails: the page shows no button, never a wrong one.
- The move fails: `503` without the database's message, and the page says to try again.
- Something else happened to the job since (a run, Paul's own move): `409 not_removed`, worded.

## Out of scope
The 20 minutes per application estimate stays as it is (#992's third point).
