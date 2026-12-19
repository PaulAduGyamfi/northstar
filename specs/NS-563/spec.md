# NS-563: Offer Lever's puzzle when hCaptcha nests it in its enclave frame

Parent: #794. Issue: #1429. Requirements: APPLY-006, RES-006, NFR-TOS-002. ADR-0003, ADR-0061.

## Problem

A hosted Lever application ended with no puzzle offered in the app, and the form never went out.
NS-533 offers Lever's hCaptcha puzzle to the signed-in person, but it was built before a live puzzle
was seen.

Read from Lever's public apply page and hCaptcha's own script on 2026-12-19, with nothing typed or
pressed:

- hCaptcha puts its frames inside an "enclave" frame (`frame=enclave`) on its own host. The page
  holds two of them. The puzzle frame (`frame=challenge`) is a child of an enclave, not of the page.
- hCaptcha's script shows a puzzle by making the enclave frame visible.

`liveVerification` took a puzzle frame only when it was a direct child of the page, and only when the
page held exactly one. So it found none and offered nothing. This holds for every hosted Lever
posting.

## Change

- On `jobs.lever.co` only, the puzzle may also be a `frame=challenge` frame inside an hCaptcha
  `frame=enclave` frame that is a direct child of the page (`LIVE_CHECKS`' `inside`).
- Of several such frames only the one a person is shown counts. Two shown side by side offer
  nothing, and one covered by another is not shown. An enclave the page padded or scaled is not
  trusted.
- Directly on the page there is still at most one puzzle frame, shown or not.
- To tell which puzzle is shown, Northstar reads the puzzle frame's place, its ancestors' styles
  and what is drawn at its points, inside hCaptcha's enclave document. It reads nothing of the
  puzzle itself, changes nothing there and hides nothing from the provider.
- A nested puzzle must pass the same checks in both documents: its own frame inside the enclave, and
  the enclave on the page, with nothing over the puzzle in either.
- `livePuzzle` finds that frame and answers whether it is shown. `liveVerification` uses it.

Every other rule is unchanged: the same page and session, a fresh picture before each click, clicks
only, two minutes from the press, no picture or code kept, and never a second press. Nothing is
solved for the person (ADR-0003).

## Limits

- The live puzzle itself still hasn't been seen: showing it takes a real press. If its shape differs
  again, the run stops as a check for the person, as before.
- A puzzle that asks to drag stays a person's to finish by hand.

## Tests

In a real Chromium, on a synthetic Lever page shaped as the live one (two enclaves, each holding a
puzzle frame): the shown puzzle is found and the hidden twin is not; none is found while both are
hidden, or while both are shown; a person's click through the relay reaches the nested puzzle and the
form goes out once from the one press. The earlier shape, a puzzle directly on the page, still works.
