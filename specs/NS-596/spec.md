# NS-596: Open a visible browser for a send on a site with a live check

Parent: #794. Issue: #1520. Requirements: APPLY-004, NFR-SEC-004.
Rules: `.claude/rules/gateways.md` (NS-533, NS-563, NS-575, NS-595), ADR-0003, ADR-0042, ADR-0098.

## Problem

A hosted Lever form was sent after a person passed the site's puzzle through the app, and the
site answered status 400 with "There was an error verifying your application" (two live sends,
2026-12-20). The puzzle was answered by one relayed click in a headless browser, and the check's
service did not accept its own answer. Nothing can be submitted on such a site.

## Change

Paul chose (2026-12-20) to try a visible browser first (ADR-0098, Proposed).

- `launchGenericDriver` takes `visibleCheck`. `visibleFor` answers true only when it is set, the
  launch carries `verification` (a send bound to one application) and the host is in
  `LIVE_CHECKS`. Then, and only then, the browser starts with `headless: false`.
- The proxy, the launch arguments, the context options and the WebRTC check are the same.
- The worker reads `WORKER_VISIBLE_CHECK_BROWSER` (`on` or `off`, default `off`; anything else
  stops the worker at start) and passes it only on the send path. The page read before approval
  and `fill-only` never pass it.
- `.env.example` gets the setting with a placeholder.

## Limits

- No stealth, no flag or script that hides automation, no fingerprint change (ADR-0003).
- Northstar still never clicks inside a check by itself. Paul answers it in the window.
- A person can act in the window. The guard still allows one form POST, on the apply host only.
- A window that can't open (no display) fails the start; nothing falls back to headless.
- Whether the site then accepts the check can only be seen on a live send by Paul.

## Tests

- `visibleFor`: true for a bound send on Lever and on Ashby with the setting on; false with it
  off or unset, for a launch bound to no application, for another host, for `constructor`.
- `launchGenericDriver` launches with `headless: false` on Lever and `true` on another host, the
  proxy, arguments and context unchanged.
- `loadWorkerConfig` reads the setting and refuses a value that is not `on` or `off`.
- `browserPorts` passes `visibleCheck` only when its send path's setting is on.
