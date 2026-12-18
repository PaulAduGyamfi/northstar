# NS-493: Keep a form whose page un-requires a box group Northstar ticked

Parent: #794 (via NS-489 #1235). Requirements: APPLY-004, APPLY-006, ADR-0034 item 5.

## Problem

An employer's Lever form (and any form whose page does the same) stopped at `fill` with "the form
changed since it was opened" (`recheck_form`, `field_hash_changed`). A read-only probe that filled
each field with made-up values and read the form again after each found one change: ticking the
required "Stay Connected" box makes the page take `required` off that group. The driver compares
the whole field list's hash, so a change made by its own fill reads as a different form.

## Change

`sameFormAfterFill(opened, now, filled)` in `packages/domain/src/generic-package.ts`: the field
lists hash the same once one change is set aside, a checkbox or radio group in `filled` that was
required and now isn't, with its kind (and, through the hash, its label and options) unchanged. The
driver's `sameForm` (used at `recheck_form` and `recheck_destination`) uses it with the fill's own
box-group locators.

## Acceptance

- A box group the fill ticked that stops being required is the same form; submit is pressed once.
- Still a changed form: a group not in the fill losing `required`, a field becoming required, a
  filled text field losing `required`, the group's label, options or kind changing, a field added
  or removed.
- The driver test fails without the change.

## Out of scope

- Showing the stop's stage and detail in fill-only's cause column (a separate ticket).
