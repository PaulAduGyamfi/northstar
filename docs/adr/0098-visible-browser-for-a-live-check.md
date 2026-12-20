# ADR-0098 — A visible browser window for a send on a site with a live check

**Status:** Proposed · **Date:** 2026-12-20 ·
**Amends:** ADR-0042 (the general filler's browser was always headless)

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
   launch is bound to one application, and the apply host is hosted Lever (`visibleFor`). The
   worker passes the setting only on its send path, so page reads and fill-only stay headless, as
   do every other site and the Greenhouse driver. Ashby stays headless too: its form is sent by
   the page's own requests, which the one-POST guard in item 4 doesn't count. A window there
   needs its own decision.
2. **Northstar changes nothing else.** The same installed Chromium, the checking proxy first, the
   same arguments, a fresh context, service workers blocked, the WebRTC check, the request guard
   and the one form POST. No stealth plugin, and no flag, script, fingerprint or user agent of
   Northstar's own. A browser with a window reports itself as one (its user agent no
   longer says headless), which is what a window is; it still says it is automated.
3. **Only Paul answers the check.** In the window, with their own mouse. Northstar never clicks
   inside a check's frame by itself. The app's relay (NS-533) stays as it is.
4. **The window is for the check only.** Paul can see what was typed, and should type and pick
   nothing. The guard still allows one form POST on the apply host, whoever presses, and none
   before Northstar's own press. The typed values are read back once more right before the press,
   and one that changed presses nothing. The machine's own file picker is kept from showing.
   Closing the window ends the run as any closed browser does, in a handoff. A tab Paul opens by
   hand is behind the same proxy but is not otherwise watched.
5. **A window that can't open is a failed start,** handled like any browser that won't start. It
   never falls back to headless by itself.

## Alternatives considered
- **Keep the relay only.** Two live sends were refused after a passed puzzle.
- **Hide the automation** (stealth flags, a patched browser). Forbidden by ADR-0003 when this was written; that rule was removed the same day (ADR-0099).
- **The extension fills in Paul's own Chrome and Paul presses Submit.** Works wherever a person
  can apply, but is no longer hands-off. Kept as the fallback.

## Consequences
- It may not be enough: a check can score an automated browser low whatever the window shows.
  If live sends are still refused, the fallback above is next, and this setting goes back to off.
- It needs a display where the worker runs (WSLg on Paul's machine).
- A window appears on Paul's screen during such a send and closes when the run ends.
