# NS-490: Read long consent questions and their no-reply addresses

Status: in progress
Parent: #794 (found after NS-489 on a Lever job, 2026-12-17: still `unavailable:no_pick=1`)
Requirements: APPLY-004, ANS-001

## Why

After NS-489, a Lever job's required "Stay Connected" checkbox still couldn't be offered to Paul.
A read-only diagnostic (Northstar's own reader on the live page) showed why:

1. Its question runs past 200 characters ("Stay Connected | To ensure you receive status updates and
   interview invitations, please add no-reply@… and the @… domain to your safe sender list and
   check your spam/junk folders regularly."). The reader keeps a label only up to
   `MAX_LABEL_CHARS` (200), so it read the field as having no label, and nothing can show or
   answer a question with no words.
2. With the label kept, `isNegatedQuestion` reads the "no" of the `no-reply@` address as a
   negation, so the application page and the Gate would still refuse it.

Consent and legal questions often run past 200 characters, and many name a no-reply address.

## Behavior

- A field's label (its question) may be up to 1,000 characters (`MAX_QUESTION_LABEL_CHARS`), the
  most a stored question keeps (`askedAs`, answer_draft.question's bound). Option texts keep their
  200-character limit (`MAX_LABEL_CHARS`).
- The in-page reader cuts every string at `GENERIC_COLLECT_LIMITS.chars` (1,000). A label that
  long may be a cut one, so it is read as no label, as a longer one always was: a cut label is
  never used.
- A cut label is judged before trimming: the reader trims, then cuts, so a cut one can end in a
  space. A label sent at the cut length is refused whatever it ends in, and an aria-labelledby
  part at the cut is passed on whole instead of being trimmed again.
- `isNegatedQuestion` sets aside a no-reply mailbox's name before it looks for a negation: only
  the names `no-reply`, `noreply`, `do-not-reply`, `donotreply` (and their `_` or `.` forms), and
  only when a whole address with a lower-case dotted domain follows. The domain stays in the label,
  so a negation written into it or glued after it (`…@example.com.Isn't…`, `@not.example.com`)
  still counts, as does any other "no" or "not" and every disguise NS-274 reads through.
- Nothing else changes: hidden or lookalike characters still refuse a label, and the Gate reads
  labels through the same functions.

## Plan

1. `MAX_QUESTION_LABEL_CHARS` in `packages/domain/src/generic-package.ts`, used for `GenericField`
   labels and by the reader's `shownLabel`, which also refuses a label at the cut length.
2. `NO_REPLY_ADDRESS` in `packages/domain/src/question-match.ts`, removed from the label at the
   start of `isNegatedQuestion`.
3. Tests: a 210-character consent label is kept whole; a label at the cut length and one over the
   limit are read as none; no-reply addresses are not negations, every other negation (including
   one beside a no-reply address, an address with no dotted domain, and other mailbox names)
   still is; and the pipeline offers the Lever-shaped question on the application page.

## Out of scope

Other reasons a label can be refused. Option texts over 200 characters. The form-map route's
input schema (`packages/pipeline/src/form-map.ts`) still bounds a label at 200: it has no caller
yet, and changing a route's input needs its eval run, so it waits for that ticket. A first page
approved before this change with a 201–999 character label (read as none then) now reads
differently, so its page hash no longer matches and it is refused until filed again: fails closed.
