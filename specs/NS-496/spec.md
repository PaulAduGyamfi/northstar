# NS-496: Read dropdowns of thousands of choices

Parent: #794. Requirement: APPLY-004.

## Problem

A Lever form asks "Which university are you currently attending or did you last attend?" as a
required dropdown of 3,302 schools. The general reader allowed 100 choices per list (300 for a
dropdown labelled "Country"), so it refused the whole form (`too_many_options`) and the job could
never be filled. Long dropdowns are common: universities, fields of study, citizenship.

## Change (Paul chose option A)

- `genericOptionLimit(kind)`: a `select` may hold up to 5,000 choices (`MAX_SELECT_OPTIONS`),
  whatever its question; radio and checkbox groups, laid out on the page, stay at 100. The page's
  total stays 20,000 (`MAX_GENERIC_FIELDS × MAX_GENERIC_OPTIONS`). The country-only exception goes.
- The page reader keeps up to 5,001 choices per list (one past the limit, so a longer list is still
  reported as `too_many_options`, never passed as whole), and its whole-answer budget is 20,000
  choices.
- The job's stored form (`saveJobForm`) keeps a general filler's dropdown of up to 5,000 choices
  (ATS forms keep their 500), so the typed-answer list and the draft step, which read that stored
  copy, see the question. If the store refuses a read page anyway, the generic prepare step stops
  with `no_form` instead of going on as if it were kept (review finding).
- Nothing else changes: the approval binds the whole list as before, a question with no saved
  answer reaches Paul in To approve as a dropdown, and the driver picks by place.

## Test changes (approved by Paul)

- Reader: "a list of thousands of choices has too many options" now uses 5,001 choices.
- Reader: the country test now keeps a 249-choice "Preferred country" list and refuses 5,001.
- Domain: the country-select test becomes "a dropdown of up to 5,000 choices, any question, but
  not a radio group or past the page budget".
- New: the reader keeps a 3,302-choice dropdown whole and in order; a 101-choice radio group is
  still too many; the store keeps a 3,302-choice generic dropdown and refuses 5,001 (or 501 in a
  radio group); generic prepare keeps a page with a 3,302-choice required dropdown.
