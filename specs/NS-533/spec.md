# NS-533: Let a person pass a Lever check in the app after the press

Parent: #794. Issue: #1348. Requirements: APPLY-006, RES-006, NFR-TOS-002. ADR-0003, ADR-0061.

## Problem

NS-529 made the driver wait for Lever's script to send the form. When Lever's invisible hCaptcha
decides to show a puzzle instead, the driver ended the run at once: the page closed, nothing was
sent and the person was told to finish by hand. On Ashby that same moment is offered to the
signed-in person in the app for up to two minutes.

## Change

- After the one press on a hosted site, a shown check is offered through `verifyChallenge`, when the
  launcher gives one. Once it has gone, the driver watches again for the site's own send, for up to
  30 seconds. It never presses again. A check shown after the form's POST left is not offered.
  It ends no wait for the site's answer, and no picture is kept once a puzzle has shown.
- `liveVerification` (was `ashbyVerification`) takes the apply host. `LIVE_CHECKS` says which frame
  is the site's puzzle: Google's `bframe` on Ashby, and on Lever the hCaptcha frame whose address
  says `frame=challenge`. Every other rule is unchanged: one visible frame, nothing over it, the
  same page, a fresh picture before each click, single-use tickets bound to the session.
- A solved puzzle has five seconds to go before the run counts it as unsolved. A puzzle that comes
  after the first one went is offered too. All of it stays inside two minutes from the press.
- After a person's check no picture is kept, and only the receipt's own words of the page are.
- A pending check carries its site's name (`Ashby` or `Lever`), which the app shows.

## Limits

- Only clicks are relayed. A puzzle that asks to drag a piece can't be passed in the app: it times
  out and the application waits for a person, as before.
- Only Ashby and Lever. Another site's check, shown before the form went out, still
  stops the run at once.
- Nobody at the screen within two minutes: the run stops. Nothing is sent unless the puzzle was
  passed in its last moments. If the puzzle closes itself, the stop says "no clear receipt".
- Lever's live puzzle was not seen before this was built: Northstar keeps no picture of a check.

## Tests

In a real Chromium, on a synthetic Lever page: one and two puzzles passed send the form once from
one press, with the receipt known and only its words kept; a puzzle nobody passes sends nothing and
is offered once; a passed puzzle that stays a moment still sends; one shown after the send is
not offered, leaves no picture and doesn't end the wait for the receipt; a signed-in person's click through the real relay reaches the puzzle's frame, with
hCaptcha's hidden frame beside it. The app names the site in its messages.
