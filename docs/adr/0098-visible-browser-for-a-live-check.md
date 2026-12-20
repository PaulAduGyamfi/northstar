# ADR-0098 — A visible browser window for a send on a site with a live check

**Status:** Proposed · **Date:** 2026-12-20 ·
**Amends:** ADR-0042 (the general filler's browser was always headless) · **Builds on:** ADR-0003

## Context
On a hosted Lever posting the site's check (hCaptcha) may show a puzzle after the one approved
press. Since NS-533 a signed-in person answers it in the app: Northstar shows a picture of the
puzzle and relays the click to a headless browser. On two live sends (2026-12-20) the puzzle was
passed that way, the form went out, and the site answered status 400 with "There was an error
verifying your application" (NS-575, NS-595). The check's service did not accept its own answer.

Paul was asked on 2026-12-20 how to go on and chose: "for sites with a check, Northstar opens
your installed Chrome in a real window and you click the puzzle there with your own mouse", with
the extension filling and Paul pressing Submit as the fallback if that is rejected too. The agent
wrote this record from that answer. It stays Proposed until Paul accepts it.

## Decision
1. **A real window, for one case only.** The general filler's browser starts with a visible window
   when all three hold: Paul's setting `WORKER_VISIBLE_CHECK_BROWSER` is `on` (default `off`), the
   launch is a send bound to one application, and the apply host is one whose check a person
   answers (`LIVE_CHECKS`: hosted Lever, Ashby). The gateway decides (`visibleFor`). Page reads,
   fill-only, every other site and the Greenhouse driver stay headless.
2. **Nothing else about the browser changes.** The same installed Chromium, the checking proxy
   first, the same arguments, a fresh context, service workers blocked, the WebRTC check, the
   request guard and the one form POST. No stealth plugin, no flag that hides automation, no
   fingerprint or user agent change (ADR-0003). The browser still says it is automated.
3. **Only Paul answers the check.** In the window, with their own mouse. Northstar never clicks
   inside a check's frame by itself. The app's relay (NS-533) stays as it is.
4. **The window is the submission's page.** Paul can see what was typed. Anything they do there
   passes the same guard: one form POST, the apply host only. Closing the window ends the run as
   any closed browser does, in a handoff.
5. **A window that can't open is a failed start,** handled like any browser that won't start. It
   never falls back to headless by itself.

## Alternatives considered
- **Keep the relay only.** Two live sends were refused after a passed puzzle.
- **Hide the automation** (stealth flags, a patched browser). Forbidden by ADR-0003.
- **The extension fills in Paul's own Chrome and Paul presses Submit.** Works wherever a person
  can apply, but is no longer hands-off. Kept as the fallback.

## Consequences
- It may not be enough: a check can score an automated browser low whatever the window shows.
  If live sends are still refused, the fallback above is next, and this setting goes back to off.
- It needs a display where the worker runs (WSLg on Paul's machine).
- A window appears on Paul's screen during such a send and closes when the run ends.
