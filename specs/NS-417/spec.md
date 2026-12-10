# NS-417: removing a job frees its company, and Remove can be undone

Status: part 1 built; part 2 waits on Paul (#993)
Requirements: UX-020
Rules that apply: `.claude/rules/db.md`, `.claude/rules/tests.md`
Issue: #992 (Parent: #794)

## Why
Paul decided, through the orchestrating session, that removing a job from his queue should free the
same-company hold, and that Remove should have a "Put it back" undo.

## Behavior
1. **The hold.** `readJobsAtAppliedCompanies` and the queue's own company rule count open
   applications only. A removed application is `withdrawn`, which isn't open, so removing a job
   already frees its company. A test now goes through `removeFromQueue` to pin this. No code change.
2. **"Put it back".** Waits on Paul (#993). `withdrawn` is a final status. A way back means changing
   the state machine test's "no way out" assertion, which AGENTS.md leaves to him.

## Acceptance criteria
- [x] Removing a job through `removeFromQueue` frees its company: the other job at that company is
  no longer marked and is queued (`queue-read.test.ts`).
- [ ] "Put it back", once Paul chooses an option on #993.

## Out of scope
The 20 minutes per application estimate stays as it is (#992's third point).
