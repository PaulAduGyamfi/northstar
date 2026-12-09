# NS-346: A general-filler browser that won't close becomes a "Needs your attention" item

Status: approved (autonomous lane, ADR-0016; issue #678, parent #667; decided as options 1 + 4,
Paul delegated the choice on 2026-12-09)
Requirements: RES-005, RES-007 · ADR-0007, ADR-0042

## Why
NS-343 (#667) closes the checking proxy after 10 s whatever the browser does, and records a
browser that won't close on the `apply.browser_close` span. Killing it needs a process handle
that `launch()` doesn't give, and `launchServer` would let any local process drive the submission
browser. The decision: leave it running until the worker restarts (it can't reach the network),
and make it visible to Paul, not only a span.

## Behavior
- `GenericBrowserOptions` gains an optional `onLeftRunning(errorClass)` hook. `closeSession` calls
  it, after a close that timed out or failed and only after the proxy closed (so it can never hold the
  browser's network open), with the error's class only. A hook that throws, or doesn't answer within `BROWSER_CLOSE_MS`, is given up;
  its own class goes on the span as `northstar.browser_close.report_error`. A failed start's close
  calls it too. `launchGenericDriver` passes it through.
- The worker binds it (`browserPorts` → `leftRunningLetter`, `wiring.ts`): one `apply.browser_close`
  dead letter (`left_running`, 1 attempt, subject the candidate) per candidate and worker process,
  keyed `browser_close:<process run>`, since a restart is the fix. A failed record is logged by
  class and never fails the submission. A warning line names the error's class.
- Status words the letter: "Closing the browser after an application", with "Stop Northstar and
  start it again" as the fix. No new kill path, no `launchServer`, no migration (the kind column
  has a name-pattern CHECK only).

## Acceptance criteria
- [x] A browser that won't close tells the hook its error's class, only after the proxy closed.
- [x] A browser that closes in time tells it nothing.
- [x] A hook that throws or hangs never keeps the proxy open; a throw's class is on the span.
- [x] One letter a worker process, however many browsers it leaves; a restart files a new one.
- [x] A record that fails never throws.

## Out of scope
Killing the browser (option 2 or 3). Status showing the stuck process count.
