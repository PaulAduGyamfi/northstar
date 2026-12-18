# ADR-0045 — Obsidian dark look, a three-tab dock, Tailwind CSS and Inter

**Status:** Superseded by [ADR-0058](0058-daylight.md) (Paul, 2026-12-18: "i aprove allll", confirmed by him in the agent's session; NS-535, #1352). Proposed · **Date:** 2026-12-09

## Context
This amends ADR-0009 (B · Momentum tokens) and ADR-0038 (the main button's color).

On 2026-12-09 Paul asked for a full redesign of the web app's front end (issue #746, NS-366, parent
#493), from his spec and an HTML prototype he shared in chat. He decided:

- an obsidian dark look, high contrast, mobile first with a responsive desktop, which supersedes
  ADR-0009's B · Momentum tokens and ADR-0038's calm blue and green;
- a floating glass dock at the bottom with three tabs: Activity, Applications and Account;
- Tailwind CSS and Lucide icons (`lucide-react`), which he named in his spec, so they count as his
  OK for those two dependencies;
- Inter, loaded through `next/font`.

Rules that still hold (#746, "Rules that still hold"): the plain-words, readability and phone
tests are never loosened; AA contrast, a visible focus ring, keyboard use and
`prefers-reduced-motion`; states for no data and for "can't reach Northstar"; the approval rules.
`apps/web/src/shell.test.tsx` also held NS-328's type floor (body 18px, nothing under 14px,
48px taps, #574); Paul replaced it on 2026-12-09 ("let's not have stuff look jumbo"). It still
holds ADR-0038's rule that the main button's text is at least 7:1 and never coral.
`.claude/rules/web.md` says fonts are never downloaded at build time, because CI builds offline.

Requirements: UX-013 (navigation), UX-019 (contrast and focus), UX-020 (one status vocabulary),
UX-040 (one shell), UX-045 (closed is neutral, never red).

## Decision
- **Palette.** `apps/web/app/globals.css`'s token blocks take Paul's colors: canvas `--bg`
  `#0d0d0f`; cards and rows `--surface` `#141417`; pill and segmented track `--surface-2`
  `#18181c`; hovered row `--hover` `#1e1e24`; the chosen segment `--raised` `#26262c`; hairlines
  `--hairline` (8% white). Status colors: sent or active `--success` `#34c759`; being sent the
  same green, with a pulse (Paul, 2026-12-09: his spec had it cyan on pills and green on Live dots;
  he left it to the agent, who picked green everywhere so a row matches its dot); in the queue
  `--sky` `#38bdf8`, with a pulse; needs you `--coral` / `--coral-text` / `--handoff`
  `#f59e0b` (amber); closed `--closed` `#8e8e93` on `--closed-wash` `#1c1c20`.
- **One dark look.** The light block and the night block hold the same values, so a browser in
  either setting gets the obsidian look (`color-scheme: dark`, theme color `#0D0D0F`). Both blocks
  stay so the shell test checks contrast in both settings.
- **Main button.** `--action` is `#f5f5f7` (near white) with `--on-action` `#0d0d0f`, 18:1. It
  stays calm and never amber, so ADR-0038's rule holds; only its color changes. Links move to
  `--iris` (`#9ac1ff`) so they stay apart from body text.
- **Type.** Inter, variable weight, Latin only, from `apps/web/app/fonts/` through
  `next/font/local` (`app/fonts.ts`), with its SIL Open Font License beside it. The file is
  `inter-latin-wght-normal.woff2` from the npm package `@fontsource-variable/inter` 5.3.0. Nothing is
  downloaded at build time or by the browser. Every number is tabular (`font-variant-numeric:
  tabular-nums` on `body`).
- **Sizes.** Paul's own: 22 / 15 / 13 / 12px for section, row title (and body), subtitle and meta
  (`--text-lg`, `--text-md`, `--text-sm`, `--text-xs`), big counts 26px (`--text-xl`, the Live
  view's centre), page titles 32px (28px on a phone) and a
  44px tap size. They replace NS-328's large-type floor at Paul's word (2026-12-09: "Things are too
  jumbo … let's not have stuff look jumbo"); `src/shell.test.tsx` holds the new numbers. Paul's meta
  grey `#636366` is under 3:1 on the
  track, so it is `--faint`, for lines and marks only; meta words use `--muted` `#8e8e93`.
- **Tailwind CSS 4.3.5** (`tailwindcss`, `@tailwindcss/postcss`, dev dependencies of
  `apps/web`, built by `postcss.config.mjs`). `app/tailwind.css` imports its theme and utilities,
  never its reset, and clears its default colors, type sizes and fonts: its theme holds only
  Northstar's tokens (`bg-surface`, `text-needs`, `text-row`…), so a utility can't bring in an ad
  hoc color or size. Utilities load last and unlayered. `biome.json` parses Tailwind's directives
  in that one file.
- **Icons.** `lucide-react` 1.80.0 for the dock's icons, hidden from screen readers beside their
  words. `src/icons.tsx` stays for the pages that use it until their slices.
- **The dock.** `src/pill-nav.tsx` keeps its name, class and tests: `TABS` is Activity (`/`),
  Applications (`/pipeline`) and Account (`/settings`); `MORE` holds To approve, Jobs, Inbox,
  Interviews, Grow, Career DNA and Status. `app/workspace.css` floats it at the bottom at every
  width (no desktop sidebar): a rounded pill on `--chrome` (the dock color at 80%) over a blur,
  a 10% white edge and a deep shadow. Content keeps room above it (`pb-28`).
- **Shared pieces.** `src/ui.tsx` (`StatusPill`, `Monogram`, `ListRow`, `RowList`,
  `SectionHeader`, `PillLink`) and `src/segmented.tsx` (`Segmented`), checked by
  `src/ui.test.tsx`. Every motion stays in `globals.css`'s one `prefers-reduced-motion:
  no-preference` block.

## Alternatives considered
- `next/font/google` for Inter: it downloads the font at build time, which the offline CI build
  and `web.md` forbid.
- Keep `@fontsource-variable/inter` as a dependency and point `next/font/local` into
  `node_modules`: it works, but the plain-words test reads that path as screen text (a path with
  `@` isn't a code shape), and the dependency would carry 100+ files for one.
- Keep NS-328's 18px floor: Paul found the result too large (2026-12-09).
- Tailwind with its reset (preflight): it would restyle every existing page at once. The pages
  move to the new pieces slice by slice instead.
- Keep a light theme: Paul chose one dark look.

## Consequences
- + One dark, high-contrast look, with Paul's three tabs, and every page still reachable.
- + New screens are built from a small set of pieces on the same tokens.
- − Two ways to style for now: the existing classes in `globals.css` and `workspace.css`, and
  Tailwind utilities in the new pieces. Later slices move pages over.
- − No light theme. A person who needs one has only the browser's own tools.
- − Text is smaller than NS-328's floor for people who read with glasses; the browser's zoom is
  their tool now.
- We must keep Tailwind's theme to the tokens, keep its reset out, and keep motion in the one
  no-preference block.
- Open question for Paul: whether the light theme should come back later as an option.
