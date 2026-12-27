# NS-607: A hands-off score for real application forms

Status: draft, waiting for Paul's approval
Requirements: APPLY-001, APPLY-012, OBV-004, NFR-TOS-001, NFR-SEC-004
Rules that apply: ADR-0003, ADR-0050, ADR-0078, ADR-0093, `.claude/rules/tests.md`, `worker.md`

## Why
Paul wants applications to go out without doing anything himself. The audit of 2026-12-26 found
that 0 of 84 real Greenhouse forms would, and couldn't measure Ashby. That number came from
throwaway scripts that copied part of the Gate by hand. The next tickets each claim to raise it, so
it has to come from the real code and be repeatable.

## Behavior
- A scorer puts each form through the real steps: the form reader, storage, package preparation and
  the Approval Gate, on the in-memory test database with one made-up, fully filled-in profile.
- A form is **hands-off** only when all of these hold:
  1. it can be read and stored;
  2. it has no required section Northstar can't fill: self-identification, data consent, or the
     education and employment sections it doesn't read today;
  3. every required question is answered;
  4. the Gate's own answer is "approved by the rule", with the site switched on and no sends used
     that day;
  5. the sender can reach the form (it doesn't redirect to a site the sender doesn't support).
- The result is a funnel per site: how many forms pass each step, and how many each question group
  stops.
- **Real forms never enter this public repo.** They stay in one gitignored folder, from a file Paul
  keeps. The repo holds only counts, dates and the set's fingerprint, in `score.json`.
- CI checks the scorer on small invented forms, one per step, so the measuring tool can't break
  unnoticed. A ticket that changes question matching reruns the score on the real set and commits
  the new counts.

## Acceptance criteria
- [ ] On the saved 84 forms the scorer reports 0 hands-off, with a stop reason for every form.
- [ ] One invented form per step stops at that step, and one easy form passes.
- [ ] A form with a required education or employment section is never counted hands-off.
- [ ] No Gate or question-matching rule is copied into the scorer.
- [ ] A form that can't be read or stored counts as a stop and stays in the total.
- [ ] `score.json` holds no company, address, question or posting number.
- [ ] A lower count for the same set and profile fails CI unless the entry gives a reason.
- [ ] With the real forms missing, the command says so and never reports a pass.
- [ ] The Ashby reader opens at most 60 pages, one company at a time with a pause, types and presses
      nothing, and stops at the first refusal or bot check. Its tests use fakes only.

## Failure modes
- **Real forms missing:** the command stops and says how to restore them. CI doesn't need them.
- **A page is slow or refuses:** a slow page is recorded as not read. Any refusal ends the run and
  keeps what it has.

## Observability
None in production. `score.json` and its history are the record.

## Plan
1. **Greenhouse score** (one PR, about 250 lines). The scorer in `apps/worker/src/test/`, the
   invented forms, the made-up profile, the command `form-sample:score`, `score.json` and a short
   README. It counts a form only when `preparePackage` returns `autoApproved`, which is the Gate's
   real answer. A trial run over the 84 forms took about 9 seconds and gave 0.
2. **Ashby reader** (one PR, about 250 lines, after decision 2). A command only Paul runs, once:
   `read-forms ashby`. It uses the page reader Northstar already has, on companies drawn at random
   from the public board list the repo already uses. This PR carries a Proposed ADR, because
   reading forms only to measure them is a new use under ADR-0003.
3. **Ashby score** (one PR, about 100 lines). The same scorer over those pages. Reported as "at
   most N", because Northstar's reader skips Ashby's survey section and so can't see a required one.

## Why not store reworded copies of the forms
The first design did, so CI could score all 84. But an invented wording stops telling the truth as
soon as question matching changes, so the real set must be rerun anyway. That made about 150
reworded questions a lot of work for little protection. What we give up: CI alone won't notice a
drop on the real set. The rerun does.

## Out of scope
- Making any form pass, and reading the education and employment sections. Later tickets do that.
- Bot checks, emailed codes and missing emails. The score is what could go out, not what did.
- The same score over Paul's own queue, printing counts only. That is the number that matters most,
  but it reads his real data, so it gets its own ticket.

## Honest limits
- The Greenhouse set is 84 hand-picked, mostly well-known tech companies, one job each. It isn't
  Paul's list, and the two sites' numbers won't be directly comparable.
- NS-605's coverage number is a different thing: it shows the page reader's outcomes are tested.

## Decisions for Paul
1. **Keep the real forms out of the public repo**, in a file you store on the machine where the
   repo's agents run. Recommended: yes.
2. **Allow one read of up to 60 public Ashby application pages**, run by you with one command.
   Recommended: yes, after a look at Ashby's terms, since no terms review is recorded.

## Open questions
- Whether the Ashby reader works from a cloud session is untested. The plan assumes Paul's machine.
