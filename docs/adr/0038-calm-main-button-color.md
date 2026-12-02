# ADR-0038 — Main buttons in calm blue; red only for warnings

**Status:** Accepted (Paul, 2026-12-02: "Calm blue/green") · **Date:** 2026-12-02

## Context
This amends ADR-0009 (B · Momentum) on one point: the color of the page's main action.

ADR-0009 gives B · Momentum a coral accent, and every page's one main button (`.primary` in
`apps/web/app/globals.css`) used it: Approve, "Review 1 waiting for your OK", Save, Log it.

NS-328 (#574) holds the app to Paul's bar: "so simple a 13-year-old and an 80-year-old non-tech
person can use it." Its persona walkthrough (slice 5, posted on #574 on 2026-12-02) reported that the
80-year-old persona reads a red Approve button as dangerous and may press "Not this one" instead,
which looks safer. Coral also shows warnings: Status pills, `--coral-text` error lines and paused
switches. When the main action and a warning share a color, neither one reads clearly. UX-019
requires AA contrast; #574's standard asks for AA at minimum and AAA for body text.

Paul decided this on 2026-12-02, relayed through the agent coordinating #574 and to be confirmed by
him: main buttons use a calm blue or green, and red is kept for warnings and actions that can't be
undone.

## Decision
- **New tokens:** `--action` and `--on-action`, in both theme blocks of `globals.css`:
  - light: `#2148b8` with white text, 7.8:1;
  - night: `#9db9ff` with `#121018` text, 9.7:1.
- **Main button:** `.primary` (and `a.primary`) uses `background: var(--action)` and
  `color: var(--on-action)`.
- **Coral stays** in the palette for warnings, Status pills, error text and anything that can't be
  undone. It is never the color of a page's main action.
- **Test:** `apps/web/src/shell.test.tsx` fails when `.primary` names coral, or when either
  theme's action text is under 7:1.
- **Docs:** `docs/design/tokens.md` lists the action color beside the accents.
- **Unchanged:** the rest of B · Momentum: the warm canvas, lime for the active tab, iris for links,
  Bricolage headlines and the motion.

## Alternatives considered
- Keep coral and rely on wording: the walkthrough's finding is about the color itself, and the
  wording already said "Approve".
- Green (`#1e6b3a`, 6.5:1 with white): under AAA for the button's text, and close to the
  `--success` status color, so "done" and "do this" would look alike.
- Iris, the link color (`#5b5bf7`): white on it is 4.9:1, under the 7:1 this record asks of the main
  button, and a main button that looks like a link loses its weight.

## Consequences
- + The main action reads as safe and inviting, and red means "look out" everywhere.
- + Text on the main button meets AAA in both themes.
- − The app is less like the B · Momentum mockups. Their coral buttons are now history, and the
  mockups in `docs/design/` are not redrawn.
- We must keep coral off main actions. The shell test holds it.
- Open question: whether any action should carry a "destructive" style. Turning something down
  can be undone for 2 minutes and nothing deletes, but two main actions have no undo: "I submitted
  it" on a handoff (it moves the application to submitted once) and resuming a paused switch such as
  Sending applications (it can be paused again, not undone). A later style should look at these.
