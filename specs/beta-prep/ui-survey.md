# Clean UI pass (apps/web): survey and slice plan (prep, no issue yet)

## Survey findings
- Routes: `/`, `/approvals`, `/pipeline`, `/pipeline/[id]`, `/pipeline/metrics`, `/grow`, `/inbox`,
  `/health`, `/interviews`, `/settings/accounts`, `/settings/search`, `/career-dna`, `/jobs`, `/sign-in`.
- Nav (src/pill-nav.tsx): 5 tabs (Today, Queue, Pipeline, Grow, Inbox) + HealthDot -> /health.
  - `/career-dna` unreachable; `/jobs` only from career-dna; `/interviews`, settings only as plain links on Today.
  - Pages outside the tabs highlight no tab.
- Tokens vs globals.css: colors mostly there; missing `--sky`, `--handoff`, hero radius/shadow,
  spacing scale, type scale, motion. `#1b1530` hard-coded twice. Fonts named but not loaded
  (no new dependency: keep system fallbacks).
- Inline styles: 7 (`approval-queue.tsx` 4, `answer-preview.tsx` 1, `notice-text.tsx` 1,
  `reveal-button.tsx` 1). They become utility classes.
- Shell repeated on every page (PillNav + main.page + health fetch); "API isn't answering"
  copy duplicated ~10 times; `switch-list` misused as generic list; unstyled buttons/table.
- States: no loading.tsx / error.tsx / not-found.tsx anywhere; empty/error copy exists per page.
- A11y: no :focus-visible; contrast below AA on surface-2 chips for --success (~4.0) and
  --coral-text (~4.1); --iris borderline. One breakpoint (640px); pipeline table/filters not responsive.
- UX IDs: UX-013 nav, UX-040 tokens/PillNav, UX-018 responsive, UX-019 AA/focus,
  UX-011/041/042/043/047 Queue, UX-010/015/032 states, UX-045 minimum viable day (first-run).

## Slices (one PR each)
1. Shell + tokens: `AppShell` server component (PillNav + health dot + main), shared
   `ApiProblem` notice; spacing/type/motion/hero tokens and missing colors in globals.css;
   `:focus-visible`; utility classes replace the 7 inline styles; AA fixes for chip text colors
   (darker `--success-text`, `--coral-text`); one shared `.list` replacing misused `switch-list`.
2. Nav: "More" menu (Jobs, Interviews, Career DNA, Health, Settings) as a `<details>`/button
   disclosure (no JS dependency), current-page highlight for More pages, phone layout.
3. States: `loading.tsx`, `error.tsx`, `not-found.tsx` at the app root (and per section where
   useful), empty states that say what to do in words (not a CLI where avoidable).
4. First-run checklist on Today: API `GET /setup` (session only) returning booleans only
   (resume imported, contact set, search preferences set, a watched board, a company domain,
   passkey added, notifications on); web card linking each to its page or naming the command.
5. Queue polish (UX-011/042): keyboard A/E/S/J/K, compact rows, clearer focus/selection.
6. Phone width pass: pipeline table to cards under 640px, filters wrap; contrast audit.
Screenshots: Playwright (pre-installed Chromium) before/after at 1280 and 390 wide, on a
faked API (the web app's tests already fake fetch; a tiny local stub server for screenshots).
