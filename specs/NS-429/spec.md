# NS-429: show a stopped application's recorded reason

Status: implemented slice of #1015
Requirements: APPLY-006, UX-020

## Problem

When an application is at `needs_human` but has no open handoff card, its detail page hides the progress sentence and says only that no step is open. Its timeline may already contain the gateway's stop reason, but that line is below the fold. An older or failed run may have recorded no reason at all.

## Behavior

- For `needs_human` without a card, show the newest `apply_submission.needs_human` timeline line beside the status.
- If there is no such line, say that Northstar did not record why it stopped and point to “What the browser saw.”
- Keep existing handoff cards when they are available. Do not claim a submission happened from a status alone.
- Show one card for browser evidence on the application detail page. Open a modal with the recorded
  steps and saved screenshot on request. Closing the modal returns focus to the card and releases
  the screenshot.

## Verification

- Render the detail page with a stored stop and no card, then with neither reason nor card.
- Check a newer stop wins over an older one.
- Check that a handoff detail renders a single modal trigger.

## Issue #1015 follow-up

Offer manual completion for four additional site stops. Keep account attempts in pacing and record Oracle Submit at its own final press. Recognize a security code field. Show matching roles as proposals and accept at most one. Retire cancelled events and stale prep, including a missing calendar id.

### Plan and verification

Migration 0182 keeps the ledgers append-only. It permits withdrawal of a prep request only with a matching newer cancellation. A 404 invalidates only the calendar id used for that attempt. The next approved run can discover its replacement. Multiple packages change together to preserve the checks at each boundary.

PGlite approval, prep, interview and application ledgers. Synthetic Calendar responses and Oracle Chromium sessions. No live application. Pre-fill already rejects recorded presses. Greenhouse receipt evidence remains separate in #1154.
