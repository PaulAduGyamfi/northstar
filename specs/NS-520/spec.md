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
ancestor doesn't count, because an open dialog puts it on a form that still shows.

## Limits

- A required field, a box group and a file input are read as before. A required one is never dropped
  quietly, and a file input is often hidden behind its own button.
- If an answer Northstar fills brings a hidden section up, the form has fields nobody approved, so
  the run stops before the press as a changed form. Before, it could type the candidate's name into
  a signature nobody showed them.
- A package prepared before this change lists the hidden fields, so it stops as a changed form and
  must be prepared and approved again.

## Tests

- Reader: hidden sections, with a required field, an upload and an `aria-hidden` ancestor kept.
- Real Chromium: a section hidden by a stylesheet is not listed and the form is sent without it; an
  answer that brings the section up stops before the press.
