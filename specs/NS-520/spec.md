# NS-520: Leave out optional questions a form keeps hidden

Parent: #794. Requirements: APPLY-004, APPLY-006.

## Problem

A Lever form has an optional disability signature, a "Name" and a "Date" box, inside a section it
shows only after the disability question is answered. The general filler's reader checked only the
box itself for being hidden, so it listed both, and mapped "Name" to the candidate's full name. The
browser then waited its whole 60-second limit to type into a box that never shows, and the approved
application stopped before the press as a timeout. Any site that hides optional questions in a
section, by an attribute or a stylesheet, can do this.

## Change

`collectGenericPage` leaves out an optional text, long-answer or dropdown field the page doesn't
draw: no size, or not visible, by the browser's own layout. A marker such as `aria-hidden` on an
ancestor doesn't count, because an open dialog puts it on a form that still shows. How many were left
out goes on the run's span (`northstar.apply.undrawn_fields`), never which.

## Limits

- A required field, a box group, a file input and a kind the filler can't fill are read as before. A
  required one is never dropped quietly, and a file input is often hidden behind its own button. A
  dropdown is left out only when what is around it isn't drawn either, since a page may draw its own
  list over a hidden one.
- An optional field in a section that stays closed (a collapsed panel, a later step of one long form)
  is left out too, and the approval doesn't say so. A field only the site's script requires counts as
  optional here.
- If an answer Northstar fills brings a hidden section up, the form has fields nobody approved, so
  the run stops before the press as a changed form. Preparing it again ends the same way, so that form
  is finished by hand.
- A package prepared before this change lists the hidden fields, so it stops as a changed form and
  must be prepared and approved again.

## Tests

- Reader: hidden sections, with a required field, an upload and an `aria-hidden` ancestor kept; a
  hidden multi-select still refuses the form; the count.
- Real Chromium: fields hidden by a stylesheet, by visibility or in a closed `details` are not listed
  and the form is sent without them, while a dropdown under the page's own list is listed; an answer
  that brings the section up stops before the press.
