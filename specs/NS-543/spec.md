# NS-543: Make the Ashby live-check click test deterministic

Status: done
Requirements: APPLY-006, RES-006, NFR-TOS-002
Rules that apply: `.claude/rules/gateways.md` (the live Ashby and Lever handoff), ADR-0061, NS-121, NS-436

## Why
Parent #1257. "relays a session-bound user click to the challenge and waits for the original
receipt" (`ashby-driver.test.ts`) got `null` instead of `{ clicked: true }` on PR #1377's CI,
which doesn't touch gateways.

## The race
Reproduced locally under CPU load (1 failure in 8 runs). The user's final click reaches the puzzle,
whose answer removes its frame. Playwright's `locator.click` was still finishing its own check inside
that frame, and it timed out after 1,200 ms (`locator.click: Timeout 1200ms exceeded.`, with the frame
already detached). The click handler threw, the socket was destroyed, and the caller read `null`. So a
delivered click was reported as failed: a product race, not only a test one.

## Behavior
`liveVerification`'s click (`src/apply/browser/launch.ts`): when the click call fails but the puzzle
frame is already detached, the click is reported as delivered. The frame was current and passed
every visibility check just before the click, so its going away is the page answering it. Any
other failure stays a failed click. Nothing presses Submit again, retries, or reads the receipt:
the driver still waits for the receipt itself (NS-436), and no submission is inferred.

## Acceptance criteria
- [x] A test that forces that timing (the frame's real click, then Playwright's timeout) gets
  `{ clicked: true }`, the receipt and one press. It fails without the fix.
- [x] A click that fails with the frame still there stays `null`; the run ends as the captcha
  handoff, with one press.
- [x] The original test's assertions are unchanged; it passed 15 runs out of 15 under the load that
  failed it before.
- [x] `pnpm --filter @northstar/gateways test` passes.

## Failure modes
A frame removed for another reason during the click would read as delivered. The challenge is
gone either way, the offer closes, and the driver still waits for the receipt or hands off.

## Out of scope
Changing the click mechanism, the visibility checks or the window lengths.
