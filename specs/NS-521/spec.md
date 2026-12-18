# NS-521: Know Lever's own receipt page

Parent: #794. Requirements: APPLY-002, APPLY-006. Finishes what NS-480 left out of scope.

## Problem

After a Lever application is sent, Lever shows its receipt at the posting's `/thanks` page. The only
receipt words there are "Application submitted!" (read from two employers' public receipt pages on
2026-12-18). The receipt check looks for longer wordings such as "Thank you for applying", so an
accepted Lever application would end as "The site gave no clear receipt" at every employer.

## Change

`isGenericConfirmation` also takes "Application submitted!" on `jobs.lever.co`. Every other rule
stays: the page is this posting's receipt page, the form is gone, the words weren't there before the
press, no failure words are shown, and the driver shows the page to the check only after the form's
one POST went out. Opening the page alone, which anyone can do, proves nothing.

## Limits

- The words count on Lever only; other sites keep the longer wordings.
- An application already stopped with no clear receipt is not changed: a person checks it. Nothing
  is sent again.

## Tests

The receipt is recognised at Lever. Not on the form's own page, another posting's page, with the form
still there, with the words shown before, with failure words, with no POST sent, or on another site.
