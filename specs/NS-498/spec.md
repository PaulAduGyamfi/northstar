# NS-498: Tick several boxes when the employer asks for all that apply

Parent: #794. Requirements: APPLY-004. Follows NS-489 (a group of one box) and NS-497.

## Problem

A required "Language Skill(s) (Check all that apply)" group of 33 boxes on a Lever form stopped the
application. One answer could pick one option, so the general filler kept every group of two or more
boxes out, and Paul saw "Northstar cannot fill this field from here". Any site the general filler
reads can ask such a question.

## Change (Paul agreed)

- The application page asks Paul, with every box to tick, as it already does for Greenhouse forms.
  His answer is for this job only, stored as the ticked labels, one per line in the form's order.
- It is bound to the question and the whole option list (`genericSelectionId`, its own kind of id),
  so a pick-one answer never ticks a group, and a changed list asks again.
- A mapped field may carry `optionIndexes`, the places to tick. `mapProblems` takes them only for
  Paul's own answer and only when they are exactly the labels his text names. The Gate reads the
  answer again from storage. The field is absent on every other package, so their hashes stay.
- The driver ticks exactly those boxes, clears any other the page had ticked, and reads the group
  back before the press. It ticks one box a call, so a page can redraw between ticks.
- The package review shows the labels one per line, and is always needed ("Your profile only"
  never covers it).

## Limits

A group is offered whole or not at all: 2 to 50 boxes, 5,000 characters in all, every label clear and
distinct with no hidden or lookalike characters. Others stay blocked, as before. Nothing but Paul's own answer
ticks several boxes: no setting, banked answer or draft.

## Tests

- Domain: the places must match the text; which groups qualify.
- Pipeline: offered with every box, never to the drafter; ticks his choices; a changed list or an
  unknown label asks again. The NS-489 test that expected such a group to stay blocked now expects
  it to be offered (Paul agreed); it still isn't filled from a pick-one answer.
- Gate: refuses a box added or left out and a list he never saw; always needs review.
- Gateway: hands the driver every place. Ashby: ticks exactly the approved boxes and clears the rest.
- Driver: ticks exactly the approved boxes and clears the others; a box that doesn't take its tick
  stops before the press.
