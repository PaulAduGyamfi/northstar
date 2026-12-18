# NS-532: Keep an answer to an Ashby radio question after the form is read again

Parent: #794. Issue: #1335. Requirements: APPLY-002, ANS-001.

## Problem

Ashby names a radio question's inputs `<random id>_<field path>`. The random id is new on every
visit; the field path isn't (two public application pages, looked at on 2026-12-18, nothing typed or
pressed). The reader used the whole name as the question's locator, and a saved answer is kept
under the locator. So the next read asked the question again, however often a person answered it,
and the application never got past preparation. The field list's hash changed on every read too, so
a form approved with such a question could never match the form opened to fill it.

## Change

- `collectAshbyPage` gives such a question the locator `path:<field path>`, as NS-466 does for
  checkbox questions. Only when its radios' shared name is a random id, then exactly that path; the
  plain element holding the fieldset is the page's one element with that path; it holds nothing
  else to answer; and the title's `for` names the path. Any other radio group is read as before.
- `ashbyChoose` and `ashbyValueOf` find the question's radios by place in that holder's one
  fieldset, under the existing rules: the size must equal the approved one, and the choice is read
  back before the press.
- A blank optional "Voluntary Self-Identification" question is still left alone, judged by its
  radios' own name.
- Before the press, every Ashby choice question found by its path that the fill doesn't answer must
  be blank. The changing name used to stop a form whose optional radio question the page had already
  ticked; with a stable name this check does, for checkbox questions too. A question whose options
  can't all be found again counts as not blank.

## Limits

- An answer already saved under a random locator can't be matched to its question. A person answers
  it once more.
- A package approved before this change with a recording-consent radio in it holds the old locator,
  so it stops as a changed form, even when that optional question was left blank (which passed
  before). Nothing is sent; it waits for a person to send it back to be prepared again.
- The gateway's own allowance for that question's changing name (`sameFieldList`) now matters only
  where the reader keeps the radios' own name.
- An employer whose page ticks such a question by itself stops there, with nothing pressed, and a
  person finishes it.

## Tests

In a real Chromium, on a synthetic page with the recorded shape: two loads give the same field; four
other shapes keep the radios' own name; the blank optional survey question stays left alone; the
locator saved on one load chooses the right radio on the next and reads it back; a question of
another size is touched by nothing. Through the whole driver: the
approved option is chosen and the form sent; a question the page ticked by itself presses nothing
(radio and checkbox); one left blank still sends.
