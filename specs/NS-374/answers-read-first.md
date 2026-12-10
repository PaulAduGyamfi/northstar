# NS-374 (#794): an answer is approved only once its text was shown

From the "sends once, approves once" audit of 2026-12-10 (M1).

## Problem

An answer request (drafted, typed, edited or `this_application`) could be approved without Paul
ever seeing its text:

- "Decide several at once" listed answers (`batchItems` left them in);
- `POST /approvals/decide` had no read-first rule for them;
- the answer's own card enabled Approve before "Show the answer".

Only the Quick items card waited until every answer on it was shown (`digestActions`), and that
was the page's own hold. A drafted answer Paul approves unread is banked as his decision, so it
later counts as `bank_exact` reuse under a package rule. Nothing goes out twice, but he approved a
claim he never read.

## Change

- **API.** `POST /approvals/decide` refuses to approve an answer request, alone or in a batch,
  until this server served its text through `GET /approvals/answer` within `ANSWERS_READ_MS`
  (30 minutes, in memory, as for a rule-banked answer's package). The new outcome is
  `read_answer_first`, and nothing reaches the Gate for that id. A new port, `answerRequests`
  (`answerRequestIds`, `packages/db`, read-only, the candidate's own `answer` requests), says which
  ids are answers. `GET /approvals/answer` marks the id read only when it found the draft. A reject
  still goes through, so Paul can clear one unread.
- **Web.**
  - `batchItems` leaves answers out of "Decide several at once".
  - `mayApprove` holds an answer's Approve, and its `a` key, until "Show the answer" ran on its
    card. The card wires `AnswerPreview`'s `onShown` and says `READ_ANSWER_FIRST` until then.
  - `summarizeOutcomes` words `read_answer_first`.
  - The Quick items card is unchanged: it already shows each answer through the same endpoint, so
    the server's mark is set before its Approve.
- No migration. A restart forgets the marks, so Paul shows an answer again.
- Not covered, on purpose: the application page's "save and approve" (`POST /applications/answer`
  with `approve`, `reviewApplicationAnswer`). The server served that draft's text to the page
  (`GET /applications/questions`), and it approves the drafted request only when the exact text
  comes back; any other text is filed as Paul's own typed answer. It is Paul's action on text he
  had in front of him.
- After a restart or 30 minutes the mark is gone: hide and show the answer again to approve it.

## Tests

- API (`approvals.test.ts`):
  - an unread answer is refused with nothing decided;
  - it is approved once served, in any case of its id;
  - a batch passes only the shown answers;
  - an answer that wasn't found marks nothing;
  - a reject goes through unread.
- db (`answer-draft.test.ts`): `answerRequestIds` names only the candidate's answer requests.
- web (`approvals.test.ts`): `mayApprove`, `batchItems`, the outcome's words and the card's line.
