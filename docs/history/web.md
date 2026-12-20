# History: apps/web

Moved word for word from AGENTS.md by NS-471: what each ticket built, grouped by area.
 Every rule written here still applies; AGENTS.md summarises the main ones.
Where the two disagree, AGENTS.md and the code win.

- `apps/web/` uses Daylight (NS-440, ADR-0058). `AppShell` shares the brand and navigation
  across signed-in pages. Use Plus Jakarta Sans, Inter, Tailwind and Lucide with the palette
  in `app/globals.css`. Check both themes (`src/theme-switch.tsx`, `ns_theme` cookie).
  Reuse `CompanyMark` (`src/company-logo.tsx`) for employers. Prefer bundled icons under
  `public/companies/`, then the authenticated logo proxy and finally a letter or dot.
  Use `LoadingWire` and `ActionProgress` (`src/loading-wire.tsx`) for the spinning mark over
  a wireframe. Keep Undo reachable and respect reduced motion.
  Activity, Jobs, Applications, Review and Inbox are the five tabs. Status and Account are
  header links. The Jobs dot marks unseen strong matches per tab. Inbox marks status proposals.
  `reviewWork` shares the count of decisions, site steps and blocked applications across
  Activity, Review and `app/nav-status/route.ts`. An incomplete read gives an unknown count.
  The function `sectionOf` in
  `src/pill-nav.tsx` marks where each page lives, and `src/nav.test.tsx` checks every page is
  reachable; since slice 3 root `loading.tsx`, `error.tsx` and `not-found.tsx`, and one
  "can't reach Northstar" line, `src/cant-reach.tsx`; since slice 4 every visible string in plain
  words, held by `src/plain-words.test.ts`, and Northstar's codes named by `partName`,
  `src/plain-words.ts`; since NS-328 (#574) every visible sentence also short and everyday
  (`src/readability.ts`: at most 20 words, no long word off `EVERYDAY` or `NAMES`, Flesch-Kincaid grade 8 at
  most from 8 words), no monospace and no raw ISO date on screen, held by the same test, and (NS-328
  slice 4c) no dead end: a part that can't be read says "Nothing is lost." with Try again
  (`Unreadable`, `src/try-again.tsx`), held by `src/states.test.tsx`; since NS-292 slice 5 no page scrolls sideways at 390 or 320 wide: tables are
  `stack-table`s that turn into labelled cards under 640px, filters wrap, held by
  `src/phone.test.tsx`.
  Activity (`/`, formerly Today, NS-366 #746) opens with Strong matches, In queue, Sent and
  Needs review. "Up next" uses `todayMain` (`src/today.ts`, NS-328) for setup, blocked sending,
  finishing an application or reviewing an item in Review (`/approvals`, NS-139). When
  only finding jobs remains, hide the banner. `problemLine` combines Status (`/health`, NS-153)
  and stuck work. Keep urgent items, handoffs (`handsIntro`) and undo controls visible.
  "Fresh matches" shows up to three strong matches from the past 30 days without an application
  in freshness × fit order (`GET /jobs?view=fresh`, `newestMatches` in `src/activity-feed.ts`). Put secondary
  details in the collapsible sections. Applications polls every five seconds
  (`app/activity-feed.tsx`). This week & results, Activity history and Setup & automation
  each open separately.
  The scan lives on Activity and Jobs (`/jobs`, #1067). `ScanStatus` (`app/scan-status.tsx`) shows progress,
  offers "Check now" through `/api/system/manual-scan` and links "Scan details" to Status.
  Applications (`/pipeline`, NS-168) has Live, Queue and List views
  (`app/pipeline/applications-view.tsx`, `src/applications.ts`). Live marks and List rows open
  the peek drawer (`app/peek-drawer.tsx`, `src/peek.ts`), a dialog with the application's steps,
  newest events, typed-answer form and existing links. The board and table views still support
  URL filters by company, fit band, source and creation day (NS-207, `listApplications`).
  `/pipeline/<id>` shows the timeline from `readApplicationTimeline`. The API serves both
  reads through `GET /applications` and `GET /applications/timeline`.
  Account (`/settings`, `src/account.ts`) shows resume, job preferences, answers and
  automation shortcuts. Career DNA links to Growth plan (NS-214, `/grow`, `src/grow.ts`),
  with each track's week in words, a check-in form and last week's review.
  Since NS-208 also `/pipeline/metrics`: the funnel (found →
  applied → heard back → interviewing → offer), median days to apply and to the first reply, and
  reply rates by source, fit band and time from posting to applying, each with its count and a
  Wilson interval, or "too few yet for a percentage" under 20 (`pipelineMetrics` in `packages/domain`,
  over `readApplicationHistories`; the API's `GET /pipeline/metrics`). `wilson` lives in
  `packages/domain` (`stats.ts`); `packages/funnel` re-exports it. Inbox includes Interviews
  (NS-165, `/inbox`, INB-006): linked job-mail threads grouped by application with each one's origin badge
  (INB-008), how each thread was linked, a warning unless the company's own domain vouched for a
  sender (since NS-345 `vouchedBy`: `company`, `ats` with its own words, or null) and an "Open in
  Gmail" link, plus
  a "Needs you to link it" group (`readInboxThreads` in `packages/db`, the API's `GET /inbox`,
  `src/inbox.ts`). Each thread shows its newest classified kind (NS-261), or "Not classified yet".
  Since NS-262 Paul links a queued thread to one of his open applications, or dismisses it:
  `decideQueuedThread` (`packages/db`, `mail-link-decision-write.ts`) records one append-only
  `mail_link_decision` per queued message in the thread that has none (a repeat or a second choice
  stores nothing; a closed or other candidate's application is refused), with `mail.link_confirmed`
  on the application or `mail.link_dismissed`, by `user`, ids and counts only. A link never moves a
  status and is never sender-verified. Decided messages leave the queue (`listConfirmQueue`, the
  Inbox), a linked thread shows under its application as "Linked by you" (step `paul`), but never
  counts for later mail's thread step (`readLinkedThreads`): its first sender is unknown. The API's `GET /inbox/link-targets`
  (`readLinkTargets`: open applications) and `POST /inbox/decide` (session only), and Link and
  Dismiss on each queued thread (`app/inbox/queue-actions.tsx`). `/api/*` is rewritten to the API, and pages that need Paul go
  through `readSession`/`todayView` or `readApi` (`src/session.ts`, `src/system.ts`), which forward
  his session cookie to the API. It holds no secret.

- NS-547: the metrics page has "How long sending takes" (`app/pipeline/metrics/latency-section.tsx`,
  words in `src/submission-latency.ts`), read apart from `GET /pipeline/latency` so it fails alone.
  Each way of sending and each job site Northstar knows well shows its usual time and nine in ten,
  in words (`durationWords`); a group the API marks not `enough` reads "too few yet", the API tier
  reads `NO_PATH`, and a company's own site is never named.

- NS-550 slice 2 (ADR-0089): Status has "Help with applications that stopped"
  (`app/health/failure-evidence.tsx`, words and checks in `src/failure-evidence.ts`), a folded card
  with one button (never `.primary`) that posts only to `POST /evidence/export` on Paul's click.
  `fetchEvidence` saves the answer only when it is the evidence file, word for word, from a `blob:`
  URL revoked after the click, and `evidenceSavedWords` says how many stops it covers. A timed-out
  export says it may have gone through (`evidenceErrorWords`). The page never shows the file.
- "Can't confirm it's still open" (NS-592): a job the API marks `openUnverified` shows a neutral
  `.badge` (`data-tone="quiet"`, `OPEN_UNVERIFIED`) on its Jobs row and the badge with
  `OPEN_UNVERIFIED_LINE` on its page (`openUnverifiedLine`). The words never name the job site or
  how Northstar found the job; `no-sources.test.ts` holds them to that.
