# NS-565: Ask a Lever form's own check before the press, and say what it refuses

Parent: #794. Issue: #1433. Requirements: APPLY-002, APPLY-006, RES-006.
Rules: `.claude/rules/gateways.md` (NS-256, NS-467, NS-529).

## Problem

After NS-563 a hosted Lever application still ended with the button pressed, no puzzle shown, no
form sent and nothing said about why. The kept picture shows the form with its button and no check.

Lever's own script sends the form by clicking a hidden submit button, so the browser's own check of
the form runs first (read from Lever's public page script, 2026-12-19). If that check finds a field
not valid, the browser sends nothing, and a headless run sees nothing. Northstar reads its own
values back before the press, but never asked the form whether it is valid. This is the likely
cause, not yet seen on the live form: the new stop is also how it gets confirmed.

## Change

- On the hosted Lever shape (`leverPress`), right before the press, the driver asks the form's own
  check (`readInvalid`, checked by `invalidKinds`). A field not valid presses nothing.
- The stop says only fixed codes: each field's kind and the check's own reason
  (`checkbox.valueMissing`, `text.patternMismatch`), at most eight. Never a name, label or value.
- It is a stop before the press: stage `form_validity` on the span and the "Generic pre-click stop"
  line, as every other check there. No daily slot is used and nothing was sent.
- A form marked `novalidate` has no such check and is pressed as before.
- Lever's script takes `required` off a box group at the hidden submit's click when one of its
  boxes is ticked or it sits in a hidden section (`requiredCheckboxGroups.js`, read 2026-12-19).
  Such a box would not stop the send, so it is not counted.
- A fill-only run reaches the same check, since it stops at the press itself.

## Limits

- Only Lever's shape. On another site a script may send a form the browser's check refuses, so
  stopping there could block a send that works.
- A field the page marks not valid only after the press is not seen here.
- Anything else Lever's click handler repairs before its hidden click would read as not valid
  here and stop a form that would have sent. The page script shows only the box groups; the first
  fill-only run on a live form is the confirmation.

## Tests

In a real Chromium, on a synthetic Lever page: a form holding a field its own check refuses is not
pressed and nothing is sent, and the stop names the kind and reason; the same form made valid is
pressed once. A `novalidate` form is pressed. A box Lever's script clears at
the click is not counted, and a required group with nothing ticked is. `invalidKinds` keeps only
known codes.
