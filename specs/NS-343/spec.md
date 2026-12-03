# NS-343: end a general-filler browser that won't close, and record it

Status: waiting on a decision (see Open questions)
Requirements: RES-005
Rules that apply: ADR-0007, ADR-0042, `.claude/rules/gateways.md` (the general filler's browser)
Parent: #560 (issue #667)

## Why
`launchGenericBrowser`'s `close()` (`packages/gateways/src/apply/browser/launch.ts`) waits at most
10 s for Chromium, then closes the checking proxy whatever happened. A browser that hangs can't
reach anything, but its process is left running and nothing records it, so stuck Chromium
processes could pile up in the worker.

## Behavior
- A browser that doesn't close within `BROWSER_CLOSE_MS` (10 s) is killed through Playwright's own
  process handle, never a shell command; the proxy is still closed after it.
- The session's close records the error's class only (`BrowserCloseTimeout`) on a span: no URL or
  page data.

## Acceptance criteria
- [ ] With a fake launcher whose `close()` never settles, the kill happens and the proxy is closed.
- [ ] The span carries the error's class only.
- [ ] A browser that closes in time is never killed.

## Failure modes
A kill that itself fails is recorded by class too; the proxy still closes.

## Observability
`apply.browser_close` span: outcome (`closed`, `killed`, `kill_failed`) and the error's class.

## Out of scope
Changing the proxy, the launch arguments or the WebRTC check.

## Open questions
`chromium.launch()` gives no public process handle, and Playwright's own close never kills a
browser whose graceful close hangs. Only `chromium.launchServer()` exposes `kill()`. Asked the
orchestrator (2026-12-03) whether to switch the general filler to `launchServer` and
`chromium.connect` (a loopback WebSocket with a random path per session), recorded in ADR-0042.
