# NS-203 slice 6: edit a waiting answer from To approve

Issue #179 (APR-002), parent #68. Agent-filed chain back to Paul's #68.

## Why

To approve shows a drafted answer through "Show the answer", but Paul can only approve it or turn
it down. To fix one sentence today he has to turn it down and type the whole answer again on the
application's page. Replies and packages already have an Edit button on their card (slices 2–5);
answers are the last kind without one.

## What already exists

- `answer_draft` (NS-281): the stored draft behind every `answer` request.
- `fileTypedAnswer` (NS-341): Paul's own wording, filed as `user`. It cites nothing, gets a fresh
  answer id, and the Queue says "You wrote this answer yourself". No rule ever approves it.
- `reviewApplicationAnswer` (#710): on the application page, it withdraws the draft by `user`,
  files his wording through `fileTypedAnswer` and approves it, all in one transaction. This is the
  lighter edit rule.

## What this slice adds

1. **`editAnswerDraft`** (`packages/db`, `answer-draft-write.ts`). It takes the candidate, a
   request id and Paul's text. In one transaction, under the application's row lock:
   - It reads the stored draft behind that request. The request must be the candidate's own
     `answer` request, still pending: no live decision, not withdrawn.
   - It withdraws the request by `user`. Approving the old request is refused from then on
     (`Withdrawn`).
   - It files his text through `fileTypedAnswer`, keeping the draft's application, field, known
     question, kind and confidence.
   - The new request waits in To approve. It is not approved for him, unlike #710's page, which
     saves and approves together.
   - Unchanged text, empty text, or a request that is gone or decided stores nothing.
   - Answers: `NotFound`, `NotPending`, `Unchanged`, or the new request's id.
2. **`POST /approvals/edit-answer`** (session only, `apps/api/src/approvals.ts`, mirroring
   `edit-reply`), with `{ requestId, text }`:
   - Text over the bank's bound (`MAX_ANSWER_CHARS`) is refused.
   - Text naming the application's company is refused (`names_company`), as typed answers are:
     a banked answer is reused on later applications.
   - Answers: `404 not_found`, `409 not_pending`, `400 invalid:<check>`, else the new request's
     id.
3. **The Queue.** "Show the answer" gets an Edit button for the short text. Save sends it after
   the same checks the reply edit uses (not empty, within the bound, changed), then reloads. The
   new card reads "You wrote this answer yourself".

## Rules kept

- **One request is one send** (ADR-0017). The edit is a new request under a new subject, so it
  uses no `approval_edit` row and needs no migration. The old request is closed by Paul's
  withdrawal, which shows in the feed: "You withdrew a request".
- **No rule approves an edited answer.** It is filed as `user` with no grounding, so ADR-0046's
  check never passes it.
- **The text is Paul's words.** It never goes into an event, span, log or error.

## Done when

- After an edit, approving the old request is refused, and the new request's hash is
  `answerContentSha256` of the edited text.
- The withdrawal and the new request each show in the feed.
- The endpoint answers 401 without a session.

## Not in this slice

- Editing a long text (`longText`). Drafts only ever set the short text.
- Editing a general filler package. Its card has no Edit (NS-336), so nothing needs the allowlist.
