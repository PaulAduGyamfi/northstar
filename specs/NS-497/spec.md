# NS-497: Answer the school question, and ask Paul the ones with a "not" in them

Parent: #794. Requirements: APPLY-004, APPLY-012. Decision: ADR-0079, amending ADR-0034
items 3 and 4.

## Problem

Two required questions on a Lever form could be filled by nobody. Northstar refuses any label with
a "not" in it, because a saved answer to the plain question would say the opposite. The refusal
also hid the question from Paul ("Northstar cannot fill this field from here"), for:

- "Which university are you currently attending or did you last attend? Please select "Other
  (School Not Listed)" if your school is not listed.": a fact his profile already holds.
- A consent question on AI notetakers, whose text ends "will not impact your candidacy".

Any site the general filler reads can ask either.

## Change (Paul agreed to both)

- **The school.** A new value key, `education:school`, is the newest school in the current resume
  import (`latestSchool`): the only one, or the one whose dates are surely later than every
  other's. Anything unclear gives none. A question about the present alone is left to Paul. It fills only a label that is the school question word
  for word (`asksLatestSchool`; the one extra allowed is the "Other, if not listed" instruction), in
  a text box or as the one dropdown or radio option naming the school, spelling aside
  (`schoolOption`). No match goes to Paul; Northstar never picks "Other".
- **Questions with a "not".** The application page now asks Paul, in the employer's words, with
  every option including "I do not consent" (a list of up to 100 goes whole or not at all). His answer is `this_application`: this job only, bound
  to the exact wording and whole option list. Northstar never answers one from a setting or banked
  answer, and never drafts one.
- **The Gate** checks both again from storage. Neither counts as "Your profile only", and the
  school is never a later page's value. Labels and options with hidden or lookalike characters stay
  refused everywhere.

## Not in this ticket

"Check all that apply" groups of several boxes (next ticket).

## Tests

- Domain: which school is newest, which labels are the question, which option is picked.
- Pipeline: the school is picked or typed; an unlisted or unknown school is offered to Paul; a
  question with a "not" is offered in the manual view only, with every option; his pick fills it
  while the options are the same; a disguised label stays blocked.
- Gate: takes the newest school with review, refuses another school, "Other", another question and
  a later page; takes Paul's own pick on a "not" question only as worded.
- No existing test's assertion changes, apart from the new `school` field in the stored-inputs one.
