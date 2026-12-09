# NS-366: Redesign the web app: obsidian dark, mobile first, three-tab dock

Status: built (one PR)
Requirements: UX-013, UX-014, UX-019, UX-020, UX-040, UX-043, UX-045 (docs/requirements/12-ui-ux.md)
Rules that apply: ADR-0009, ADR-0038 (both amended by this ticket's ADR), ADR-0002, ADR-0018,
ADR-0041, `.claude/rules/web.md`, `.claude/rules/tests.md`, issue #746 (Paul's spec), parent #493.

## Why
Paul asked on 2026-12-09 for a full redesign of the web app's front end from his spec and an HTML
prototype: obsidian dark, high contrast, mobile first, with a floating three-tab dock (Activity,
Applications, Account), a Live view of the applications Northstar is working on right now and a
slide-up peek drawer for one application. It replaces the look of #711/#712 and NS-340.

## Behavior
After all slices:
- Every page uses the obsidian palette (canvas `#0D0D0F`, surface `#141417`, track `#18181C`,
  hover `#1E1E24`, hairlines `rgba(255,255,255,0.08)`), Inter loaded through `next/font` from a
  local file (no download at build time), and tabular numbers on every count and time.
- A floating glass dock at the bottom holds three tabs: Activity (`/`), Applications
  (`/pipeline`) and Account (`/settings`). To approve, Jobs, Inbox, Interviews, Grow, Career DNA
  and Status stay reachable from a menu in the dock and from the pages that own them.
- Activity shows the newest 5 matched jobs (`GET /jobs`), a Sent · In queue · Needs you switch
  with counts, and one row per application in the chosen group (`GET /applications`).
- Applications has List (status chips, a search box) and Live view (round company marks for the
  applications being worked on now, from `progress`, polled like `working-now-poll.ts`).
- Tapping a row or mark opens a peek drawer built from `GET /applications/timeline`, with only the
  actions the API already supports (See the resume, Open the job posting, answer a question, go to
  To approve).
- Account gathers Paul's agent settings (presets, send-for-me rules, jobs wanted, resume, daily
  limits) and links to the rest of Settings.
- No mock data ships; no number is shown that the API does not give.

## Slices
Built in this order on one branch and shipped as one pull request (Paul, 2026-12-09, through the
orchestrator: "Do it at once"; the issue asked for one PR per slice):
1. ADR-0045 amending ADR-0009 and ADR-0038; Tailwind CSS and `lucide-react`; Inter; obsidian
   tokens; shared components; the dock. Every page stays reachable.
2. Activity.
3. Applications with Live view.
4. The peek drawer.
5. Account.

Screenshots of every screen at 390 and 1280 (viewport height and full page) go in
`specs/NS-366/shots/`, from a stand-in API with synthetic data.

Design references: Paul's three prototype screens shared in chat on 2026-12-09 (Activity, the
Applications Live view, the peek drawer).

## Acceptance criteria
- [x] `src/nav.test.tsx`: every signed-in page is reachable from the dock or its menu, and each
      page marks exactly one place.
- [x] `src/plain-words.test.ts`, `src/readability.ts` rules and `src/phone.test.tsx` pass
      unchanged in strength (never loosened).
- [x] `src/shell.test.tsx`: tokens hold AA contrast, a visible focus ring, hex colors only in
      token blocks, no inline styles, tap targets at least 44px, Paul's type sizes (15 / 13 / 12px).
- [x] All motion (float, pulse, drawer slide) sits inside `prefers-reduced-motion: no-preference`.
- [x] Every screen reads only the real API through `readApi` / `apiFetch`; a failed read shows
      `Unreadable` or `CantReach`.
- [x] `pnpm turbo run lint typecheck test build --filter=@northstar/web` passes.

## Failure modes
- API unreachable: `CantReach` with Try again, as today.
- One read fails (jobs, applications, timeline): that part shows `Unreadable`; the rest renders.
- Polling: never while hidden or with a read out; a 401 stops it (`workingNowPoller`).
- No data: each list says so in plain words, never a made-up number.

## Observability
Front end only: no new events or spans. Every action still goes through existing API endpoints,
which emit their own events.

## Out of scope
- New API endpoints or new actions. Approvals stay with the Gate's endpoints and undo window.
- `packages/ui` (not created).
- Light theme design work beyond keeping it legible (the look is dark first; see the ADR).

## Open questions
- Paul asked for Inter through `next/font`, and the rules forbid downloading fonts at build
  time. The Inter file is kept in `apps/web/app/fonts/` with its licence and loaded with
  `next/font/local` (no font dependency). Dependencies added: `tailwindcss`,
  `@tailwindcss/postcss` and `lucide-react`.
- Words from the prototype that fail the plain-words test are replaced and listed in each PR.
