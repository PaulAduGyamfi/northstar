# NS-468: Read Lever's question labels

Parent: #794

## Why

After NS-467, fill-only on two Lever postings reached the form and stopped in the general reader
(read-only diagnostics of 2026-12-17, structure only):

- Every Lever question keeps its words in its block's own `div.application-label`, apart from the
  field. A custom question's field has no `<label>`, so it read with no label and could map to
  nothing; a standard field's `<label>` wraps the whole block, so its label carried the required
  mark and other words ("Full name ✱ …").
- An optional marketing-consent checkbox shares its name with a hidden input (the value sent while
  it is unticked). The reader read the name as two kinds of control and refused the whole form
  (`unreachable_field`).
- A required list of 3,302 universities was over the answer's own 500-choice bound, so the whole
  answer was refused as malformed (`threw:read`) instead of the check saying it has too many
  options.

## What changes (all in `collectGenericPage`)

1. A control's label, and a radio or checkbox group's, is first the words of the nearest ancestor
   holding exactly one `div.application-label` as a direct child, when that ancestor or its parent
   is an `application-question` block, with Lever's ✱ left out. Two such labels, or one outside a
   question block, give none here, and the reader goes on to its usual order.
2. An optional radio or checkbox whose name only a hidden input shares is left out (never filled),
   not counted unreachable. A required one, or one sharing its name with another shown kind, is
   still refused.
3. A select's choices are read up to 500, the answer's own bound, so a longer list reaches the
   check as `too_many_options` rather than an answer the check must reject whole.

`DomElement` gains an optional `children` (an element's own child elements) for item 1.

## Tests

- Labels: a standard field, a custom text box and a radio group each read their block's words
  without the mark; a block with two labels, or a label outside a question block, gives none.
- The optional box beside its hidden twin is left out; a required one still refuses the form.
- A 3,302-choice list reads as `too_many_options`.

## Out of scope

Filling a list of thousands of choices (Palantir's university question): it needs its own design
(typing to the exact option), a follow-up issue.
