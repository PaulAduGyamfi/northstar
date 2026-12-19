# NS-575: Say how Lever answered a form that was sent

Parent: #794. Issue: #1459. Requirements: APPLY-004, OBS-001.
Rules: `.claude/rules/gateways.md` (NS-521, NS-529, NS-553, NS-569), ADR-0088, ADR-0094.

## Problem

A hosted Lever application was pressed, a person passed the site's check in the app, the form's
POST left, and the run ended "the site gave no clear receipt". Lever's receipt page reads as a
receipt (its public page, read 2026-12-19), so the browser most likely never reached it. From
outside two causes look the same: Lever answered the send by showing the form again, or Lever had
not answered when the wait ended.

## Change

- With the last reads before the press (every check before the press still runs after it), on `jobs.lever.co` the driver reads which document the page shows
  (`leverDocument`: when its load began on the browser's own clock, and its HTTP status).
- When the form's POST left, the "Lever post-click form" line also carries `endedOn` (`form`,
  `receipt` or `other`, from the page's address by `hostedReceiptPath`), `answer` (`new_page` when
  the document began later than the one pressed, `same_page`, `waiting` when the page held the
  read back for 2 s as one still loading the answer, or `unread`) and `status` (the new
  document's status, 100 to 599, else null).
- `pnpm start` adds plain words to "let the form go out": the page ended on Lever's receipt
  address; Lever answered by showing the form again (with the status); Lever hadn't answered when
  Northstar stopped waiting; or the page ended on another address.
- Paul agreed (2026-12-19) to change the same test assertion on this line once more.

## Limits

- Diagnostics only. They never decide "sent" (ADR-0088): only the receipt page's own checks do.
  They never allow another press, and carry no address or page text.
- A page script can change the address without a new document, so `endedOn: receipt` with
  `same_page` is possible and proves nothing.
- The values are read in the page, so a page script can forge them, within the fixed values
  (which answer, any status from 100 to 599). Never trust them; a person reads them.
- A send the site never answers reads as `waiting` or `same_page`, depending on whether the
  browser holds the read back. Both get the same words.

## Tests

In a real Chromium, on a synthetic Lever page: a send answered with the receipt, with the form
again (status 422), and never answered each give their own values; only the receipt case is a
confirmation. Unit tests for the checks and the terminal's words, including values off the lists.
