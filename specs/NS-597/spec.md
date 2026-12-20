# NS-597: Open a visible browser for a send on a site with a live check

Parent: #794. Issue: #1521. Requirements: APPLY-004, NFR-SEC-004.
Rules: `.claude/rules/gateways.md` (NS-533, NS-563, NS-575, NS-595), ADR-0003, ADR-0042, ADR-0098.

## Problem

A hosted Lever form was sent after a person passed the site's puzzle through the app, and the
site answered status 400 with "There was an error verifying your application" (two live sends,
2026-12-20). The puzzle was answered by one relayed click in a headless browser, and the check's
service did not accept its own answer. Nothing can be submitted on such a site.

## Change

Paul chose (2026-12-20) to try a visible browser first (ADR-0098, Proposed).

- `launchGenericDriver` takes `visibleCheck`. `visibleFor` answers true only when it is set, the
  launch carries `verification` (bound to one application, so never a page read) and the host is
  `jobs.lever.co`. Then, and only then, the browser starts with `headless: false`.
- Ashby stays headless: its form is sent by the page's own requests, so nothing there would stop
  a send a person pressed in the window before Northstar's own press.
- In a window the driver reads the typed values back once more right before the press (stage
  `readback_before_press`), and a `filechooser` listener keeps the machine's file picker closed.
- The proxy, the launch arguments, the context options and the WebRTC check are the same.
- The worker reads `WORKER_VISIBLE_CHECK_BROWSER` (`on` or `off`, default `off`; anything else
  stops the worker at start) and passes it only on the send path. The page read before approval
  and `fill-only` never pass it; for `fill-only`, which binds an application too, that is the
  only thing keeping it headless.
- `.env.example` gets the setting with a placeholder.

## Limits

- No stealth, no flag or script that hides automation, no fingerprint change (ADR-0003).
- Northstar still never clicks inside a check by itself. Paul answers it in the window.
- A person can act in the window. On Lever the guard still allows one form POST, on the apply
  host only, and none before Northstar's press. A tab opened by hand is behind the proxy only.
- Northstar adds nothing that hides automation, but a browser with a window reports itself as
  one. Paul accepts ADR-0098 knowing that.
- A window that can't open (no display) fails the start; nothing falls back to headless.
- Whether the site then accepts the check can only be seen on a live send by Paul.

## Tests

- `visibleFor`: true for a bound send on Lever with the setting on; false with it off or unset,
  for a launch bound to no application, for Ashby, for another host, for `constructor`.
- A launch that fails with a window is one launch, the proxy closed, never a headless retry.
- In a real Chromium, a key typed into the form after the read-back presses nothing in a window.
- The worker's `workerActivities` passing the setting to the send path alone is held by review
  and the types, not by a test of its own: the read and fill-only call sites pass nothing.
- `launchGenericDriver` launches with `headless: false` on Lever and `true` on another host, the
  proxy, arguments and context unchanged.
- `loadWorkerConfig` reads the setting and refuses a value that is not `on` or `off`.
- `browserPorts` passes `visibleCheck` only when its send path's setting is on.
