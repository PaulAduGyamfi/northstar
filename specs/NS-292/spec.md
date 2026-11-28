# NS-292: Finished-product UI foundation

Status: autonomous lane (ADR-0016), issue #494 (Parent: #493, Paul's)
Requirements: UX-010, UX-013, UX-015, UX-018, UX-019, UX-040
Rules that apply: ADR-0009 (B · Momentum), ADR-0018 (session guard), `.claude/rules/web.md`,
`docs/design/tokens.md`, `docs/requirements/12-ui-ux.md`

## Why
The beta has to look and work like the finished product (Paul, 2026-11-28, #493). "It needs to be
easy to use. It should be made for a nontechnical person, so no jargon that they question the
meaning of and no clutter." The survey on `beta-prep-ui` (`specs/beta-prep/ui-survey.md`, e658cc0)
found these problems:
- some pages can't be reached;
- every page rebuilds its own shell;
- tokens are missing;
- there are inline styles;
- there are no loading, error or not-found states;
- there is no visible focus;
- two chip colors fail AA;
- there is one breakpoint;
- copy is full of engineering words.

## Behavior (by slice, one PR each, all in `apps/web`)
1. **Shell and tokens.**
   - One `AppShell` (`src/app-shell.tsx`) renders the nav, the health dot and `<main className="page">` for every signed-in page.
   - `globals.css` defines the full token set from tokens.md, in light and night: the missing `--sky` and `--handoff`, the hero radius and shadow, and the spacing, type and motion scales. There are no hard-coded colors outside the token blocks.
   - A visible `:focus-visible` ring.
   - AA-safe text colors for chip labels on `--surface-2`.
   - The seven inline `style={…}` attributes become classes.
2. **Navigation.** The five tabs stay. A "More" disclosure lists Jobs, Interviews, Career DNA, Status and Settings. Every page is reachable, and the tab or "More" entry the page lives under is marked `aria-current`.
3. **States.**
   - `loading.tsx`, `error.tsx` and `not-found.tsx` at the app root.
   - One shared component for "can't reach Northstar right now", used everywhere the API is unreachable.
4. **Plain words.**
   - Every visible string uses everyday words.
   - No ids, hashes or codes on screen; details go behind "Show details".
   - `src/plain-words.test.ts` fails on the banned words (#494 comment) in visible text.
5. **Phone width.** Pipeline table to cards, filters wrap, nothing scrolls sideways at 390 px.

## Acceptance criteria
- [ ] Slice 1: `src/shell.test.tsx` checks the following, and `pnpm --filter @northstar/web test` passes.
  - Every page under `app/` that uses the nav does so through `AppShell`.
  - Every tokens.md color is defined in both themes.
  - There is no hex color outside the token blocks.
  - `:focus-visible` exists.
  - Chip text colors reach 4.5:1 on `--surface-2` in both themes.
  - There is no `style={` under `app/`.
- [ ] Slice 2: a nav test renders each route's nav and finds exactly one `aria-current`, with every route reachable from it.
- [ ] Slice 3: the root state files exist and render the shared component, checked by a test.
- [ ] Slice 4: `src/plain-words.test.ts` passes.
- [ ] Slice 5: Playwright screenshots at 390 px show no horizontal scroll.
- [ ] Every PR has before and after screenshots at 1280 and 390 wide, taken against a stubbed API.

## Failure modes
The UI only reads the API.
- The API is down: the shared notice (slice 3), and no page shows data without a session (web.md).
- A health read fails: the nav shows no dot rather than a wrong one, as today.

## Observability
No new events or spans: presentation only.

## Out of scope
- `packages/ui`.
- Downloaded fonts (system fallbacks only).
- The command palette.
- The Today checklist and the Queue's keyboard polish (#498).
- The Jobs "Queue it" and Pipeline "Prepare again" buttons (#495).

## Open questions
- Settings had two pages and no index. Decided in slice 2: a `/settings` index page lists both, and "More → Settings" opens it.
