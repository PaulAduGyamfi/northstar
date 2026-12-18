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

The same public pages carry a cookie notice whose untyped "Dismiss", "Accept" and "Deny" buttons
(`cc-btn`) counted as submit buttons left on the page, so the form never counted as gone. On
`jobs.lever.co` those buttons are left out of that count. Any `<form>`, or any other submit or
untyped button, still means the form is not gone.

## Limits

- The words count on `jobs.lever.co` only; other sites keep the longer wordings. Lever's EU host
  is not covered: its receipt page hasn't been read.
- The POST going out doesn't by itself prove that Lever accepted it. The evidence is the POST and
  then this posting's receipt page together. If Lever ever sent a refused application to that page,
  it would be recorded as sent; nothing seen suggests that it does.
- An application already stopped with no clear receipt is not changed: a person checks it. Nothing
  is sent again.

## Tests

The receipt is recognised at Lever. Not on the form's own page, another posting's page, with the form
still there, with the words shown before, with failure words, with no POST sent (also in a real
Chromium, where the page's script fakes the receipt), or on another site. In a real Chromium the
form's POST goes out and is answered with the receipt page (sent), the form again, the words beside
another button or a form, and no receipt words (none of them sent).
