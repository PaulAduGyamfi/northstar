# NS-341: Type and save an answer a form question needs

Status: in progress
Requirements: ANS-005, ANS-006, APR-001, UX-013 (no dead end)
Rules that apply: ADR-0002, ADR-0017 (answers never auto-approvable), ADR-0016,
`.claude/rules/db.md`, `.claude/rules/web.md`, `.claude/rules/api.md`
Issue: #663 (parent #574; Paul's answer to question 1 on #656)

## Why
An application can stop because a required form question has no saved answer. Its page says
"answer 1 question" but offers nowhere to do it. Paul chose a new place to type the answer.

## Behavior
1. **Which questions.** `GET /applications/questions?id=` (session only) answers the questions the
   application is waiting on that Paul can answer here: `draftableForApplication`'s list (required
   free-text questions whose own label matched a known question), each with the field name, the
   known question's wording (never the employer's label) and the form's length limit. Each says
   whether an answer for it already waits in To approve.
2. **Saving.** `POST /applications/answer` (session only, `{ applicationId, fieldName, text }`)
   finds the question again on the server (the browser names a field only, never a question,
   kind or confidence), refuses one that isn't in the list (`not_waiting`), one with an open
   answer for it already (`already_waiting`), and text that is empty, over the form's limit or
   over 5,000 characters. Otherwise it files the answer with `fileTypedAnswer` (`packages/db`): the
   same `answer_draft` row and Gate `answer` request as a drafted answer, under a fresh bank id,
   with no stories or resume lines cited, and the request filed as `user` (Paul's own words).
3. **The Gate.** `requestTypedAnswer` (`approval-write.ts`, exported from that file only, like
   `requestApprovalWithFacts`) is the one way a request is filed as `user` besides Paul's own edit:
   kind `answer` only, no facts. It waits for Paul like any answer (no policy can approve an
   answer, and `saveApprovedAnswer` refuses a policy decision).
4. **The Queue** says "You wrote this answer yourself." for such a request, in place of what it
   cites (`GET /approvals/answer` gains `writtenByYou`, read from the request's actor).
5. **The page.** `/pipeline/<id>/answers` lists the questions with a box each and Save, says what
   happens next (it waits in To approve; once approved, Northstar uses it the next time it gets
   the application ready), and marks a question already waiting. The application page's "answer N
   questions" need links to it.

## Acceptance criteria
- [ ] A typed answer is filed as an `answer` request by `user`, with an `answer_draft` row citing
      nothing, and it waits for Paul.
- [ ] Approving it banks it under the question's canonical id; rejecting it banks nothing.
- [ ] `requestTypedAnswer` refuses any kind but `answer`; `requestApproval` still refuses `user`.
- [ ] The API refuses a field not waiting, one already waiting and an over-long answer, by code.
- [ ] The Queue words a typed answer as Paul's own.
- [ ] The page and link pass the plain-words, phone and state tests.
- [ ] Checks pass in `packages/db`, `apps/api` and `apps/web`.

## Failure modes
- The questions can't be read: the page says so with Try again; nothing is filed.
- The application moved on (not queued any more): the list is empty and saving is `not_waiting`.
- Two saves at once: the second finds the first open (`already_waiting`) or the Gate's subject rule
  refuses it; nothing is banked twice (`saveApprovedAnswer` is one per request).

## Observability
The Gate's own `approval.requested` event ("Waiting for your approval: answer") is the feed line;
the text never enters an event, span or log.

## Out of scope
Drafting with the model, editing a saved answer, choice questions, questions the matcher can't
name, and starting the application again (the next pipeline run does).

## Open questions
None.
