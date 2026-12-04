# NS-343: end a general-filler browser that won't close, and record it

Status: done in part; killing the process waits on Paul (#678)
Requirements: RES-005
Rules that apply: ADR-0007, ADR-0042, `.claude/rules/gateways.md` (the general filler's browser)
Parent: #560 (issue #667)

## Why
`launchGenericBrowser`'s `close()` (`packages/gateways/src/apply/browser/launch.ts`) waits at most
10 s for Chromium, then closes the checking proxy whatever happened. A browser that hangs can't
reach anything, but its process is left running and nothing records it, so stuck Chromium
processes could pile up in the worker.

## Behavior
- Closing a session waits at most `BROWSER_CLOSE_MS` (10 s) for the browser, then closes the proxy
  whatever happened, as before.
- An `apply.browser_close` span records the outcome (`closed` or `left_running`) and, for
  `left_running`, the error's class only (`BrowserCloseTimeout`, or the close's own error), with
  the span's status set to error. Never a URL or page data.
- A failed start's browser close has the same limit, so it can't keep the proxy open.
- The leftover browser is not killed yet (see Decision).

## Acceptance criteria
- [x] With a fake launcher whose `close()` never settles, the proxy is closed and the span says
      `left_running` with `BrowserCloseTimeout` (`launch.test.ts`).
- [x] A browser that closes in time records `closed` with no error.
- [x] A failed close is recorded by its error's class only.
- [x] A failed start whose browser won't close still closes the proxy within the limit.
- [ ] The leftover browser is killed: waits on Paul (#678).

## Failure modes
A leftover browser has no network (the proxy is closed) and stays until the worker restarts.

## Observability
`apply.browser_close` span: `northstar.browser_close.outcome`, `northstar.browser_close.error`,
error status when left running.

## Out of scope
Killing the process; changing the proxy, launch arguments or WebRTC check.

## Decision
`chromium.launch()` gives no public process handle, and Playwright's own close never kills a
browser whose graceful close hangs. Only `chromium.launchServer()` has `kill()`. The orchestrator
agreed to try `launchServer` on conditions, but the security review showed its server answers
`GET /json` with the endpoint's path and accepts any connection, so any local process could drive
the submission browser. As the orchestrator's conditions said, that falls back to recording the
leftover browser and a `needs:paul` issue (#678) for how to end it.
