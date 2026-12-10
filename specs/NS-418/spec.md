# NS-418: an end-to-end test of the hands-off flow

Status: done
Issue: #995 (`Parent: #794`)
Requirements: APPLY-004, APR-003, INB-004, INB-011
Rules that apply: ADR-0050 (the "Your profile only" rule), ADR-0002, `.claude/rules/worker.md`,
`.claude/rules/tests.md`

## Why
Paul wants Northstar to apply for him with no step of his when an application needs only what he
already gave it (#794: "There shouldn't be anything for me to do besides login and test it out").
Each piece of that flow has its own tests; nothing ran it end to end.

## Behavior
A new test, `apps/worker/src/hands-off-e2e.test.ts`, runs the worker's own activities on PGlite in a
real Chromium, over the fault tests' harness (`src/test/loop-harness.ts`, `src/test/ats-pages.ts`):

1. The board poll finds a job whose form asks only for contact details and the resume, scores it,
   and the starter queues it.
2. The pipeline files a package built only from stored details, and the Gate's built-in "Your
   profile only" rule (NS-407) approves it at filing: nothing waits in To approve.
3. Past the undo window the relay signals the run, and its activity sends the form to the stub
   Greenhouse once.
4. The notifier claims and sends the "Application sent" push.
5. The worker's Google reads pass runs the inbox steps over a synthetic confirmation email to the
   application's tagged address, from the company's saved domain with Gmail's DMARC pass. The
   rules sort it, and the application moves to `confirmed` by itself. The notifier then pushes
   "Application confirmed" (`checked: true`).

A second case: since NS-416 (#990) a form with a factual question Paul's stored setting answers
(the sponsorship question) is approved by the same built-in rule and sent with his answer, no tap.

A third case: a form with one narrative question the bank can't answer stops the package, the
worker's drafting step files a drafted answer to To approve, and Paul's one approve of it is all it
takes. The next run banks it, the package that reuses it is approved by the same built-in rule, and
it is sent with that answer.

The harness gains a form choice (`FormQuestions`: the factual question as before, none, or the
narrative question) for both the ATS's API and its page, and an optional answer-draft step.

## Acceptance criteria
- [x] The hands-off case passes with the real Chromium (in CI a missing browser fails it).
- [x] The factual-question case passes with no tap (NS-416).
- [x] The drafted-answer case passes.
- [x] The fault, beta, limits, current-board and general filler tests on the same harness still pass.
- [x] Both reviewers ran; AGENTS.md and `.claude/rules/worker.md` mention the test.

## Failure modes
Test code only: nothing in the product changes.

## Observability
None new.

## Out of scope
- Google's token swap: the reads pass's `access` port is stood in for (its own tests cover it).

## Decisions made without Paul
- The fakes are the ATS, Temporal, Gmail (Google's REST answers for `gmail.googleapis.com`) and the
  push service, as asked. The model's drafting call is a stand-in too, passed to the worker's own
  `answerDraftPorts` the way `answers-e2e.test.ts` does, since no test may call the Claude API.
- A sibling test over the shared harness, not a longer `beta-e2e.test.ts`: the beta test keeps
  Paul's own approval through the API, and this one shows the path with none.
