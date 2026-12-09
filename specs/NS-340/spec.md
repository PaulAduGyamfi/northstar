# NS-340: Make the app look finished: components, depth and motion

Status: draft
Requirements: UX-013, UX-030, UX-031, UX-033, UX-043, UX-045 (`docs/requirements/12-ui-ux.md`)
Rules that apply: ADR-0009 (B · Momentum), ADR-0038 (calm blue main button), `.claude/rules/web.md`,
`docs/design/tokens.md`. Issue #661 (agent-filed, Parent #493).

## Why
Paul, testing the beta (2026-12-03): "The UI is still so basic. Make it look like a finished
product. It looks raggedy and underdeveloped. … Why is there a plain dropdown? Why are there plain
hyperlinks? There have to be some moving parts, some animated parts."

## Behavior
Slices, each its own PR:
1. **Tokens and components, then Today.** The component set lives in `apps/web/app/globals.css` (CSS
   only, inline SVG for icons, no new dependency):
   - **Buttons:** hover and press states.
   - **Fields:** styled selects (a drawn arrow, not the browser's) and inputs.
   - **Links:** links as buttons, or styled text links with a hover underline.
   - **Cards:** depth and soft shadows.
   - **Status:** badges and pills.
   - **Loading and feedback:** skeleton loaders in place of "Loading…", and a toast for saves.
   - **Icons and empty states:** a small inline-SVG icon set and empty-state art.
   - **Motion utilities:** entrances, hover lifts, count-up, expand and collapse, shimmer.

   Today then becomes a polished dashboard, and the nav's active tab gets an indicator that slides.
2. **Pages a few at a time:** To approve, Jobs, My applications, Inbox; then Grow, Interviews, Career
   DNA, Status; then the Settings pages. Slices 4f–4j of NS-328 already reworded some of these;
   this restyles them.

Rules every slice keeps:
- **Colors:** B · Momentum colors only through `--…` tokens; the page's one main button stays calm blue.
- **Accessibility:** AA contrast in light and night themes, and the focus ring.
- **Size and layout:** 48px tap height, no sideways scroll at 320 and 390.
- **Words:** the plain-words and readability tests.
- **Motion:** short (≤ 300 ms), and none at all under `prefers-reduced-motion`.

## Acceptance criteria
- [ ] Slice 1: the component classes exist in `globals.css` with tests in `shell.test.tsx`:
      - every new color is a token;
      - every animation and transition is off under `prefers-reduced-motion: reduce`;
      - selects draw their own arrow and keep the tap height;
      - text links show an underline on hover and focus.
- [ ] Slice 1: Today uses them. `src/states.test.tsx`, `phone.test.tsx` and the plain-words tests
      pass. There are before and after screenshots at 390 and 1280 in the PR, and nothing scrolls
      sideways at 320 or 390.
- [ ] Later slices: each page restyled with before and after screenshots at 390 and 1280.

## Progress

- Slice 1 landed in PR #680. PR #687 refreshed the shared palette, navigation, and motion.
- The To approve slice gives the current request its own card, shows how many requests are waiting,
  and uses icons and a callout to explain approvals. The paired screenshots in `shots/` use the
  same synthetic queue on main at `a908c06f` and on the updated slice at 390 and 1280 pixels.
  Chromium also checked 320 pixels, both themes, reduced motion, and focus after selecting another
  request.
- Jobs, My applications, Inbox, Grow, Interviews, Career DNA, Status, and Settings still need
  their page-specific design passes and paired screenshots.

## Failure modes
None at run time: CSS and markup only. A browser without a CSS feature falls back to the
plain control, still usable.

## Observability
None: no events or spans change.

## Out of scope
- New features or wording changes beyond what a component needs.
- A component library package (`packages/ui` waits for its own ticket).
- Any new dependency (ask first).

## Open questions
- None yet; the look follows ADR-0009's B · Momentum direction.
