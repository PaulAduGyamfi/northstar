# NS-343: end a general-filler browser that won't close, and record it

Status: done
Requirements: RES-005
Rules that apply: ADR-0007, ADR-0042, `.claude/rules/gateways.md` (the general filler's browser)
Parent: #560 (issue #667)

## Why
`launchGenericBrowser`'s `close()` (`packages/gateways/src/apply/browser/launch.ts`) waits at most
10 s for Chromium, then closes the checking proxy whatever happened. A browser that hangs can't
reach anything, but its process is left running and nothing records it, so stuck Chromium
processes could pile up in the worker.

## Behavior
- The session starts a Playwright browser server (`launchServer`, WebSocket on `127.0.0.1` only,
  port 0, Playwright's own unguessable path) and connects to it once; the endpoint is never
  logged, returned or put in a span (ADR-0042 item 9).
- A browser that doesn't close within `BROWSER_CLOSE_MS` (10 s), or whose close fails, is killed
  through the server's `kill()` (at most `BROWSER_KILL_MS`, 5 s), never a shell command; the
  proxy is closed after it whatever happened.
- A start that fails kills the browser server it started, then closes the proxy.
- The session's close records the error's class only (`BrowserCloseTimeout`) on a span: no URL or
  page data.

## Acceptance criteria
- [x] With a fake launcher whose `close()` never settles, the kill happens and the proxy is closed
      (`launch.test.ts`).
- [x] The span carries the outcome and error classes only.
- [x] A browser that closes in time is never killed.
- [x] A kill that never finishes still closes the proxy and says `kill_failed`.
- [x] In a real Chromium, a page's WebSocket and request to the server's endpoint fail while the
      endpoint listens on 127.0.0.1 (`generic-browser-e2e.test.ts`).

## Failure modes
A kill that itself fails is recorded by class too; the proxy still closes.

## Observability
`apply.browser_close` span: outcome (`closed`, `killed`, `kill_failed`) and the error's class.

## Out of scope
Changing the proxy, the launch arguments or the WebRTC check.

## Decision
`chromium.launch()` gives no public process handle, and Playwright's own close never kills a
browser whose graceful close hangs. Only `chromium.launchServer()` exposes `kill()`. The
orchestrator agreed (2026-12-03) to switch to `launchServer` and `chromium.connect`, on conditions:
127.0.0.1 only, a random port and path per session, a real-Chromium test that a page can't reach
the endpoint, an ADR-0042 amendment (item 9) and a security review.
