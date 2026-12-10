# NS-374 item 10, slice 2: draft unmatched required questions for this application only

Parent: #794 item 10 (ANS-004, ANS-006, APPLY-001). One migration, 0149
(`this_application_answers`).

## Problem
A required free-text question the question list doesn't match (`not_matched`), and the confirm
step (slice 1, #900) couldn't place, always stops the package. Nothing drafts it: answer drafts
cover only `no_bank_answer` questions, keyed by a canonical question.

## Decisions (orchestrator, under Paul's standing approval)
- New answer kind `this_application`, keyed by the form field and **never banked** (no
  `bank_answer` row, never reused). Built with a per-field canonical id (`field-` and 16 hex of the
  field name, `FIELD_ANSWER_ID`) instead of a null one: every reader and writer already keyed on the
  canonical id (typed answers, edits, reviews, the Queue) keeps working, and a CHECK ties the kind,
  the id's shape and the stored question together.
- The employer's label goes to the answer-draft route inside `untrustedBlock("question", …)`. The
  route already treats the question as an employer's text (prompt v3, recorded at 8/8, with two
  cases that plant an instruction in the question), so **no new prompt version**: v3 is reused.
- The security reviewer reviews it.

## What it does
1. **Pick** (`draftableQuestions`, `packages/pipeline`): a required free-text question assembly
   left `not_matched`, not disguised (`isDisguisedLabel`), becomes a draftable question of kind
   `this_application`, asked in the employer's own words (the label, cut at 1,000 characters).
2. **Draft** (`draftMissingAnswers`): the same `draftAnswer` and checks (every sentence cites
   Paul's stories or atoms verbatim; names and numbers from what it cites; never the company's
   name). Its id is `answerIdFor(applicationId, fieldAnswerId(fieldName))`. One draft per
   application and field, ever; another application's field of the same name never counts.
   Picking unmatched questions is opt-in (`{ unmatched: true }`), which both package callers pass.
3. **File** (`fileAnswerDraft`): the same Gate `answer` request, no facts, never rule-approved
   (`fileDraft` never asks the Gate whether a rule may approve this kind, and migration 0149's
   `approval_policy_answer_check` refuses a rule's approval of it at commit), stored with the label (`question`, ≤ 1,000
   characters, no control characters) so To approve can show what was asked.
4. **Show** (`GET /approvals/answer`, `answerLines`): the employer's question (through
   `postingText`) and a line saying the answer is for this application only and won't be reused.
5. **Never bank**: `readApprovedAnswerDrafts` leaves the kind out; `saveApprovedAnswer` refuses it.
6. **Use** (`readPackageInputs` → `assemblePackage`): the application's own approved
   `this_application` answers, by field name (an approval past its undo window, not undone or
   withdrawn), fill that field when code finds nothing else. The value counts `new` for the Gate.

## Migration
- A CHECK: `kind = 'this_application'` exactly when `question` is set and `canonical_id` is a field
  id (`^field-[0-9a-f]{16}$`).
- `answer_draft.kind` CHECK adds `this_application`.
- `answer_draft.question` text, null unless `this_application` (≤ 1,000 characters, no control
  characters).
- `answerContentSha256` covers the question for the new kind only (the field through its
  `field-` id, with the application), so stored hashes of the other kinds are unchanged.
- `approval_policy_answer_check` (0138) is recreated to refuse a policy approval of a
  `this_application` draft at commit too, so the database holds the code's rule (security review).

## Review notes
- Questions for this application only are offered after the bankable ones, so they never use up a
  run's or a day's drafts first.
- The stored question is cut by whole code points, to at most 1,000 UTF-16 units.
- The field id is the form field and its question (`fieldAnswerId(fieldName, question)`): when the
  employer rewords a question after Paul approved an answer, the old answer no longer fills it, and
  the new wording gets a new id, so Northstar drafts again and Paul can type one again (second
  review). A required field whose limit shrank below an approved answer still stops as `too_long`
  for Paul to handle by hand.
- An edit from To approve may name the company for this kind, as the typed page may: it is never
  reused (`answerContext`'s `reused`).
- A negated narrative label ("Why would you not…") is also drafted for this application only: it
  is never banked, so the negation can't carry to another form.
- Paul can type one of these answers himself on the typed-answer page, so a draft he turned down
  is never a dead end: the page lists the job's own question (cleaned) and files his answer for
  this application only (orchestrator, 2026-12-10). Assembly fills `{company}` in it.

## Tests
- A required unmatched question is drafted in the employer's words and filed for Paul.
- A disguised label, an optional one, a choice field: never drafted.
- An approved `this_application` answer fills that field on the next package; it counts `new`;
  it is never banked and never fills another application.
- A rejected, undone or withdrawn one fills nothing.
- To approve shows the employer's question and "for this application only".
