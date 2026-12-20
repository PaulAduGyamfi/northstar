# NS-595: Keep a picture of the page that refused a sent Lever form

Parent: #794. Issue: #1517. Requirements: APPLY-004, OBS-001.
Rules: `.claude/rules/gateways.md` (NS-121, NS-358, NS-533, NS-575), ADR-0003.

## Problem

A hosted Lever form was sent after a person passed the site's check, and Lever answered with
status 400 and no receipt (the NS-575 line, seen on a live send 2026-12-20). What its page said
can't be seen: once a check was shown no picture is kept (NS-121), so a puzzle image is never
saved. Without the page there is nothing to fix from.

## Change

Paul agreed (2026-12-20) to one exception. The driver's `screenshot()` still answers nothing
after a person's check, except when all of these hold:

- the site is `jobs.lever.co` and the form's one POST left;
- the page is a new document since the press (the site's answer, NS-575), never the page that
  was pressed, which is the one that showed the puzzle;
- the page is not the receipt page (`hostedReceiptPath`); a receipt keeps only its words, as before;
- the page, read at that moment by `collectPage` and judged by `challengeOf`, shows no check of
  any kind. A page that can't be read within 2 s counts as showing one;
- both of the last two still hold when read again right after the picture. If not, the picture
  is dropped.

## Limits

- A puzzle image is still never saved: a check on the page means no picture.
- The reader sees the page's own frames, as it does when it decides to offer a puzzle. The
  picture is stored for Paul alone (NS-358), never in a log, span or event.
- "A new document" comes from the page (NS-575), so a page script can forge it. It only narrows:
  the check and receipt reads still decide.
- The picture may show what Paul typed, as every kept picture may (NS-358).
- Only Lever. Ashby's check and its email code stay without a picture.

## Tests

In a real Chromium, on a synthetic Lever page where a person passes the puzzle and the site
answers the form with status 400: the picture is kept when the answer page shows no check, and
not kept when it shows a puzzle again (directly, or in hCaptcha's enclave frame) . The "can't be read" side has no
real-browser test: a page that never answers a read hangs the browser test itself. The existing cases (a receipt after a puzzle, a puzzle
first shown after the send, a form that never went out) keep no picture, unchanged.
