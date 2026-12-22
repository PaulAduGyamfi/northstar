---
paths:
  - "apps/web/**"
  - "packages/ui/**"
---

# Web app and UI kit

Use [Daylight](../../DESIGN.md) and [its tokens](../../docs/design/tokens.md) for all new work. They replace earlier visual guidance. Use the shared shell, local fonts, Lucide and Tailwind with the semantic palette. Keep the illustrated star on welcome and Activity, with its compact mark in the header. Preserve approval logic and accessibility.

`apps/web` has used a Next.js shell since NS-156. Activity (formerly Today) is at `/`,
Status at `/health` (NS-153), Review (the Queue) at `/approvals` (NS-139) and Applications
at `/pipeline` (NS-168, formerly "the Pipeline" and then "My applications").
Account includes Job site accounts at `/settings/accounts` (NS-198), Fresh-job alerts at `/settings/search`
(NS-199) and, since NS-298, contact details, job preferences, companies and form answers
at `/settings/contact`, `/settings/jobs`, `/settings/companies` and `/settings/answers`.
`SETTINGS_GROUPS` (`src/settings-index.ts`, NS-303) is checked for missing settings pages.
Account (`/settings`) shows four `ACCOUNT_SHORTCUTS` followed by seven task groups. Since NS-328 slice 4h the alert time zone is picked from a fixed list of places (`ZONE_PLACES`,
`src/search-settings.ts`) and shown as a place (`zoneWords`), never a zone code to type. Since NS-319 "What Northstar does for you", `/settings/features`, `src/feature-settings.ts`:
a big switch or picker per feature the server lists, each saying what it does, what it costs and
what it never does; its key list is a copy of `LIVE_FEATURES`, and an unknown key is left off; since NS-351 slice 2 it opens with "How much Northstar does for you", three autonomy presets (`PresetPicker`, `PRESETS` a copy of `AUTONOMY_PRESETS` held by the parity test) chosen only through `POST /settings/features/preset`, and an unknown preset name reads as Custom. A setup page saves
only through its API session endpoint, which uses the CLI's own write path and checks, and says
what to fix for each refused field, never a code. `packages/ui` doesn't exist yet: if you are
about to create it outside its ticket, stop and ask Paul. Until it lands, the color tokens
are CSS variables in `apps/web/app/globals.css`.

- Every page that shows Paul's data checks the session with `readSession` (`src/session.ts`, the
  API's `GET /me`) or `readApi` (`src/system.ts`), and renders nothing else when the API is
  unreachable (ADR-0018).
  That one line is `CantReach` / `CANT_REACH` (`src/cant-reach.tsx`, NS-292 slice 3), never a
  page's own words or a command. Since NS-328 slice 4c no part of a page is a dead end: a read that
  failed shows `Unreadable` (`src/cant-reach.tsx`: "<what> can't be read right now. Nothing is
  lost.", or a note saying what didn't happen, and a Try again button, `src/try-again.tsx`), and
  `CantReach` has Try again too; `src/states.test.tsx` fails on a page's own can't-be-read line. `app/loading.tsx`, `app/error.tsx` (never shows the error's text)
  and `app/not-found.tsx` cover every route; `src/states.test.tsx` checks them.
- A status is always shown in words as well as color (`.status-label`), never color alone.
- Bundle Inter and Plus Jakarta Sans locally through `app/fonts.ts`. The build runs offline in CI.
  Daylight (NS-440) defaults to light. `app/layout.tsx` reads the `ns_theme` cookie for
  `data-theme` and browser colors. Use `ThemeSwitch` on sign-in and in Account.
  Check both palettes for WCAG 2.2 AA contrast.
- Every signed-in page renders through `AppShell` (`src/app-shell.tsx`, NS-292). Since NS-340
  `header.top-bar` contains the brand, navigation, status label and Account link.
  Account includes Security (Add a passkey, Sign out). Pass `wide` for a wider `main.page`. Never render
  `PillNav` or a signed-in page's own `<main>` directly.
- Use the tokens and components in `docs/design/tokens.md`. Keep palette values in the theme
  blocks in `app/globals.css`. Use semantic colors, spacing, type, radius and motion tokens in
  `app/workspace.css` and component styles. No inline `style={…}`. Keep a visible keyboard
  focus ring. `src/shell.test.tsx` checks shared tokens, contrast pairs and shell markup.
- Navigation (NS-292 slice 2, NS-366, NS-440, UX-013) uses Activity, Jobs, Applications
  (`/pipeline`), Review and Inbox. Status and Account live in the header. Keep "Pipeline" off screen. Pass each page's path as `current` so `sectionOf`
  in `src/pill-nav.tsx` marks its section. `src/nav.test.tsx` checks route coverage.
  Below 860px use the bottom dock. From 860px use the header.
  Use the theme's `--action` for the page's one `.primary` (navy in light, pale blue in dark,
  at least 7:1 contrast per ADR-0038, never amber or coral).
- `src/nav-alerts.tsx` checks `GET /nav-status` on entry, after successful writes, on return
  to the tab and every 90 seconds while visible. Skip overlapping reads. The route uses the
  session APIs and returns status, count, flags and job IDs with private, no-store caching.
  `reviewWork` counts requests, handoffs and blocked applications once. Treat an incomplete
  count as unknown. Inbox marks proposed status changes. The Jobs dot
  marks unseen strong matches without applications. `ViewedJobs` remembers only IDs returned
  in the displayed Jobs list, including role filters, in this tab (`sessionStorage`).
- Phone width (NS-292 slice 5): no page scrolls sideways at 390 or 320 wide. A table is a
  `stack-table` with a `data-label` on every cell (its rows become cards under 640px); a filter
  form is `.filters` (fields wrap). `src/phone.test.tsx` checks both. A dropdown, file picker or
  field never grows past its column (`max-width: 100%`), and a flex row's parts take
  `min-width: 0` so they can shrink (NS-328 slice 4e). A form drawn once per item (a feature, an
  alert setting) never uses `.primary` (`page-actions.test.ts`). Times and dates show in words
  ("3 hours", "Nov 23, 2026", `calendarDay` in `src/day-words.ts`), never "h" or a raw date.
  An application that needs Paul links each need to the page that fixes it (`needsLinks`).
  Since NS-339 a stop whose reasons the page can't name, or that gave none, links to Status
  (`fallbackLink`), `browser_off` to "What Northstar does for you", and every stop code the API
  passes on has a sentence (`STOP_SENTENCES`).
- Plain words (NS-292 slice 4, #493): every visible string makes sense to someone who has never
  seen a terminal. No engineering word (package, gate, kill switch, breaker, dead letter, worker,
  atom, tenant, ATS, API, pnpm and the rest of `BANNED` in `src/plain-words.test.ts`, which fails
  on any in visible text), no command, id or code on screen: a server's own reason goes behind
  "Show details". Northstar's codes are named through `partName` (`src/plain-words.ts`), and a
  browser call with no answer says `REACH_FAILED`. Since NS-328 slice 4j an activity line never
  names a job site's software (`board` and `siteThing` in `packages/domain`'s `feed.ts`: "a
  company's job list", "the company's job site"); health lines still name the part that broke. Since NS-305 the same test also reads
  `packages/domain`'s `feed.ts`, `health.ts` and (NS-308) `part-names.ts` (`SHOWN_FROM_DOMAIN`), since feed lines and
  health reasons are shown as the API sends them; a new domain file shown word for word joins it.
  Since NS-308 the names behind `partName` and `siteName` (`PARTS`, `SITES`, `ROUTES`, and
  "A part of Northstar" / "a job site" for unknown codes) are an exact copy of
  `packages/domain/src/part-names.ts`, which the API's feed lines use; `part-names-parity.test.ts`
  fails when they differ, so change both. Likewise `NOT_BUILT` (`src/system.ts`, NS-313) is a copy
  of `packages/domain`'s `NOT_BUILT_SWITCHES`, held equal by `unbuilt-switches-parity.test.ts`.
- No job sources on screen (NS-484; Paul: sources are confidential). No visible text names a
  job-data provider or how Northstar finds jobs: say "Northstar found new jobs" or "a company
  hiring for roles like yours". `src/no-sources.test.ts` reads the web app, the service worker, the
  extension and the domain lines shown as sent, and fails on `SOURCE_DENYLIST` (code only, never
  on screen). A job's posting link, its employer, the site to apply on, Paul's own profile and his
  Gmail stay visible.
  Since NS-486 the same holds for the app's own links and addresses: the alert-email filter is
  `source=alerts` (an old address still works and is rewritten), and the test reads every internal
  link the app writes. A posting link the user opens to save the job stays as it is.
- Simple for everyone (NS-328, #574: "so simple a 13-year-old and an 80-year-old can use it").
  The same test holds every visible sentence, and the domain lines shown as sent, to
  `src/readability.ts`. A sentence of 4 or more words fails when it is over 20 words, or has a word
  of 4 or more syllables that isn't on `EVERYDAY` or `NAMES` (the app, Google's products and the
  job sites; any other capitalized word is checked, so Title Case hides nothing). A sentence of 8 or more words also fails above Flesch-Kincaid grade 8. Rewrite a
  failing sentence; never add to `EVERYDAY` to pass one unless the word is truly everyday.
  `globals.css` uses no monospace (code, kbd, pre and samp take the body's font), and no page
  writes a raw ISO date or `toISOString()` into its text.
  Keep the compact scale Paul requested for NS-366 on 2026-12-09, replacing NS-328 slice 3's
  18px floor. Daylight uses 12px and 13px for supporting text, 15px body, 19px and 22px
  headings, 23px mobile titles and 26px display. Use the shared type tokens. Keep controls
  at least `--tap` (44px) tall, including summaries, menu items and nav tabs.
  A link that stands alone as an action is made a full tap tall in slice 4.
  Since slice 2 a list of things that happened (the feed, a timeline) goes through `feedDays` and
  `whenWords` (`src/feed-cards.ts`): cards by day, repeats folded, times in words; never a column
  of clock times. Only the same kind by the same actor folds, and a kind folds lines that differ
  only when it has a sum in `SUMMARIES` that is true of every such line (count jobs by name, not
  events); never give approvals, reveals or failures a sum. Day headings and time words are worked
  out in the browser only (`now` starts null), so they never differ from the server's render.
  Since NS-318 slice 2a Activity's feed also gathers a day's lines about one job into one card
  (`feedDays(…, { byJob: true })` on the API's `jobKey`, never shown), headed by where the
  application stands (`jobCardTitle`, `src/feed-progress.ts`, from event types only, never by
  parsing a line), with its steps behind a tap; Paul's settings (`SETTINGS_TYPES`) fold into one
  card a day. `STANDS_ALONE` lines never join a card, whatever their job: a decision, undo or
  withdrawal of an approval, the auto-approval rules, a push that never arrived, a safety switch and
  a stuck item. Board reads are never summed (a failed one must show), and a line with no job and an
  application's timeline stay line by line.
  Since slice 2b-2 an application's step (the API's `progress`) shows in words only through
  `src/progress.ts` (`stepLabel`, `progressLine`, `needsWords`, `journeySteps`, `workingNow`):
  codes are read as text and an unknown one is left out, never shown raw. Since NS-366 Activity's
  feed and Applications' Live and List views poll `GET /applications` every 5 s through
  `applicationsPoller` (`src/working-now-poll.ts`: never while hidden or with a read still out; a
  401 stops it; Applications asks for its own filtered path, so a poll never drops a filter), and a
  list that couldn't be read says so until it has read it, so "not working on anything" is never
  said without knowing. A card or row shows a step only where it says more than the status word (`cardStep`).
  Since NS-337 an application's progress also shows as `ProgressBar` (`app/progress-bar.tsx`): a
  `role="progressbar"` whose value and words come only from `progressPercent` (the reached step's
  place on the journey; never a made-up or creeping number), with a spinner and `WORKING_WORD` only
  while `isWorking`. A stop for Paul or a wait for his OK never spins. The fill's width is one of
  the fixed `data-at` steps in CSS, never an inline style. Keep the same words and values
  visible with reduced motion. An application's page asks for itself again every 5 s
  while working. `RefreshWhileWorking` skips pending refreshes. Application pages, lists and the
  drawer pause checks while hidden, check on return and have no time limit while active.
  After a confirmed `POST /applications/prepare-now` start,
  `PrepareNow` also refreshes for up to 30 s while the same stop remains. A failed start only
  names a setting or worker issue when the API confirms it. Missing forms offer the HTTPS
  posting for inspection, never a manual submission action or a second automatic retry.
  Both retry buttons show `RetryLabel` during the request. Keep the visible logo and label
  on `PrepareNow` through the follow-up checks, even after the global loader disappears.
  Since NS-337 slice 2 a working step's bar also says how much longer it usually takes
  (`timeLeftWords`, from the API's `estimate`), worked out in the browser only (`TimeLeft`,
  `now` starts null): never a negative number or a new guess past the usual time, only "Taking
  longer than usual", and nothing for a step that began over 6 hours ago.
- An application's page shows "What was sent" (NS-327 slice 2, `app/pipeline/[id]/what-was-sent.tsx`,
  words in `src/sent.ts`) from the API's `GET /applications/sent`, read apart so it fails alone:
  when and on which site (`sentLine`), whose OK (`approvedLine`), the job site's last page and the
  answers as text only (never HTML), a warning only when another resume went out, and the resume
  behind "Open the resume" (the Queue's `ResumePreview`). The card says "The resume we sent"
  only when `sameResume` is true. Otherwise it labels the file "The approved resume".
  Show the receipt's card before the confirmation and answers. Without a readable receipt,
  show "Current resume for this job" below progress when the timeline includes a job ID.
  Read that file through `GET /jobs/resume` only on click and keep it outside "What was sent".
  Preserve receipt errors. A `404` reads "Northstar has no copy" only for a status reached
  once it went out (`noCopyLine`), without guessing who sent it.
- "What the browser saw" (NS-358, `app/pipeline/[id]/browser-saw.tsx`, words in
  `src/browser-saw.ts`) shows on an application waiting for Paul's hands, read only when he asks
  from `GET /applications/diagnostic`: the steps in words (`stepLines`; an unknown code is left
  out) and the last page's picture from a `blob:` URL of type `image/png` made and revoked in that
  component, only when `pngBytes` finds a PNG; never a `data:` URL, storage or the page URL. The
  "Finish it yourself" card links to it (`browserSawHref`). Its first line (`leadLine`) says a
  stop may have gone out unless the API's `pressed` is false (no press row, NS-389), the card's
  own rule; a missing `pressed` reads as pressed. Since NS-436, for `no_confirmation`,
  `stepLines` distinguishes a field marked invalid after sending from a missing receipt.
  Both call for checking the site or email before sending again. Neither proves delivery.
- Account → "Sending without asking" (NS-326, `/settings/send-for-me`, `src/send-for-me.ts`)
  changes Paul's auto-approve rule only through the API's `/settings/send-for-me` session routes,
  which check it with the Gate's own parser. The page says what always holds (a known job site, a
  form sent before, the two-minute stop) and that settings answers still wait; it never offers to
  loosen those. "Check what it would have sent" saves nothing. Since NS-352 slice 2 it also has one
  switch per other kind (`KindSwitch`, `/settings/send-for-me/kinds`): a rule only says yes for
  Paul, so the words never claim a calendar or Gmail write happens by itself. Since NS-408
  (ADR-0053) prep plans, follow-ups and replies to recruiters start on (the API's `byDefault`, worded
  by `KIND_BY_DEFAULT`), and their switches turn each off through the same route.
  Since NS-416 it also has the built-in rule's own card (`ProfileSwitch`, words in `PROFILE_WORDS`):
  it only flips `agent:profile-send` through `POST /system/kill-switches`, reads its state from
  Status's parts (`profileSendOn`: no row is on, an unreadable list is unknown and offers no
  button), and never says a draft goes out by itself.
- Activity's "Going out by themselves" (NS-416, `app/auto-approved.tsx`, words in
  `src/auto-approved.ts`) lists what a rule approved still inside its undo window, from
  `GET /approvals/auto-approved`, polled while the tab is visible. Its countdown reads the API's
  `effectiveAt`, as the Queue's does. Its Undo is the Queue's own `POST /approvals/undo`, worded
  by `undoErrorWords`. It never names Paul's own rule, only whether it was the built-in one.
- Account → How Northstar works → "Gmail and Calendar" (NS-320 slice 2, `/settings/google`, `src/google-connect.ts`)
  connects and disconnects only through the API's `/settings/google/*` session routes. Connect
  sends the browser only to an `https://accounts.google.com/` link the API gave. The result Google
  returns with is a fixed code worded by `resultLine`; an unknown one shows nothing.
  Since NS-415 slice 2 a second card, "Drafts and prep time", connects and disconnects the write
  grant only through `/settings/google/writes/*`, words Google's return from the `writes` query
  key (`writeResultLine`), and always says Northstar never sends an email.
  Since slice 3 Status always offers its `google_writes`, `gmail_drafts` and `calendar_writes` switches (`FIXED`) and lists the two loops
  (`gmail_drafts`, `prep_writes`) with `writesOff` words while they can't run.
  Since slice 4 Activity's checklist puts "Reconnect Gmail and Calendar" first only when
  `GET /setup`'s `googleWorking` is false (a connected sign-in broke); never before Paul connects.
  Since NS-360 Status lists the sign-in as "Gmail and Calendar" (kind `connection`): broken reads
  "Needs reconnecting" with a link to `/settings/google`, and Activity's main button goes there
  ("Reconnect Gmail and Calendar") when that is the first thing left to set up.
  Since NS-360 slice 2 a part of kind `setup` (the sending browser) reads "Needs setting up" with
  `NO_BROWSER_MEANING` (down, linking to "What Northstar does for you") or `HEADLESS_MEANING`
  (degraded), both pointing to the guide through `inGuide`, and Activity's main button is "Set up
  sending" (`sendingBlocked`, after setup and before handoffs).
- "Approved, waiting to send: N" (NS-384 slice 2, `src/waiting-to-send.ts`) shows on Status and
  Activity from the API's `GET /system/waiting-to-send`, only while approved applications can't go
  out, with why (`waitingView`): sending off links to "What Northstar does for you", a browser
  that isn't ready to Status (no link on Status itself), a pause names "Sending applications" and links to Status's Pause or resume
  (`#pause-or-resume`). A failed read shows nothing, never a count of 0 as a problem.
- "What runs in the background" on Status (NS-351 slice 3, `src/loops.ts`) lists the API's
  `GET /system/loops`, read apart so it fails alone: each loop by name (`LOOP_NAMES`, a copy of
  `WORKER_LOOPS` held by the parity test; an unknown loop or outcome is left out), how often it
  runs (`everyWords`) and its last pass in words (`agoWords`); "Never yet" before its first pass,
  and an unreadable list never says a loop is off. A loop the worker leaves unstarted until its settings are
  there (notifications, Gmail and Calendar reads, interview prep) gets an `off` pass at start and
  reads "Off" with every reason it may be off and when it last checked (`LOOP_OFF_WORDS`); when no loop has ever run, Status's
  headline says Northstar hasn't started (`NEVER_STARTED`, `neverStarted`), never "Everything is working." (the
  2026-12-10 click-through).
- Companies to watch (NS-330 slice 4) says how many companies Northstar found (`foundCountLine`)
  and has one "Stop/Start finding new companies" button (`DiscoveryToggle`), which only flips the
  `source:discovery` switch through `POST /system/kill-switches`, as the Status page does.
- A page that sends Paul to the setup guide (`docs/runbooks/beta.md`) names the section through
  `inGuide` (`src/setup-guide.ts`, NS-307), never "the setup guide" by hand: `setup-guide.test.ts`
  fails on a pointer written by hand or a section the guide has no heading for.
- Every swipe and drag has a visible button and a keyboard key (UX-043). Cards under review lock
  can't be swipe-approved (UX-041).
- Use the feedback guidance in tokens.md. Respect `prefers-reduced-motion`.
- The finished look (NS-340, #661): use the classes and pieces in the Daylight component rules
  (`.badge`, `.skeleton*`, `.toast`/`Toast`, `Icon`, `.icon-chip`, `.lift`, `.enter`,
  `.link-arrow`, `.live-dot`, and since NS-366 `src/ui.tsx`'s `StatusPill`, `Monogram`, `ListRow`,
  `RowList`, `SectionHeader`, `PillLink` and `src/segmented.tsx`'s `Segmented`) before writing a new one.
  Gate motion with `prefers-reduced-motion: no-preference` in shared or component CSS.
  Keep the real number in the server markup. Use Lucide or the shared `Icon`. Hide decorative
  graphics from screen readers and give icon-only buttons accessible names and visible focus.
  Keep employer names in text. `CompanyMark` (`src/company-logo.tsx`) tries exact normalized
  bundled logos, then the authenticated same-origin proxy for eligible names, then an initial
  or dot. Never guess a logo by fuzzy match or fetch it from an employer in the browser.
  `LoadingWire` shows the star over a skeleton. `ActionProgress` waits for `apiFetch`'s 450ms
  delay for writes and opted-in reads. Keep background polling quiet and Undo reachable.
- Rejections render as neutral "Closed" (`--closed`), never red. No guilt or loss copy (UX-045).
- One status vocabulary everywhere, from the application state machine (UX-020).
- Every score, skip and grade has a "why" (UX-014).
- No secrets in client code. The browser reads and writes app data only through the
  same-origin API and the read-only, session-backed `/nav-status` route.
- A handoff for required fields (NS-361) lists the form's questions as plain text from the API's
  `missing` (the employer's words, already cleaned by `postingText`) and links to "Answers for
  application forms"; never a field name or a value.
- "Fill with the extension" (NS-522, ADR-0080 option 1, `ArmFill` in `app/prefill-code.tsx`,
  words in `src/fill-arm.ts`) arms one application only through `POST /applications/fill-arm` on
  Paul's click, shows the arm's state from `GET /applications/fill-arm` (read every 5 s while the
  tab is visible), counts down from the server's end time, and keeps the one-time code under "Use
  a one-time code instead". A refusal is worded by `armMessage`; while one-click filling is off it
  says so and links to Status's Pause or resume. Never arm on load.
- "My account is ready" (NS-322 slice 3d-2d) shows only on an account step's card (the API's
  `stage: "account"`: nothing was sent), goes only through `POST /handoffs/account-done`, and words
  each refusal with `accountDoneMessage`. The password is shown only through Account → How Northstar works → Job site
  accounts' passkey reveal; the card only links there.
- Every handoff card's steps come from `cardActions` (NS-420): its first step moves it forward,
  and `handoff-recovery.test.ts` fails on a stop reason with no words or no step. A retry after a
  press is only ever "It didn't go through, prepare it again" (`notSent: true`), shown with
  `FORWARD_WORDS.notSentWarning` and asked once more before it posts to `POST /handoffs/retry`;
  never offer a plain "Prepare it again" where the card's `pressed` isn't `false`. Each stuck-work
  kind on Status has its own step (`FIXES`), held to `DEAD_LETTER_KINDS` and real pages by
  `dead-letter-fix.test.ts`.
- A link to a page outside Northstar (an apply URL in "Finish it yourself", NS-121) goes through
  `safeHref` (https only) and opens in a new tab with `rel="noopener noreferrer"`.
- Approvals are decided only through the API's session endpoints (`/approvals/*`, NS-139). An
  undo countdown reads the API's `effectiveAt` (the database clock); the browser only counts down.
  Since NS-296 (slice 2) the Queue shows one request at a time (`currentRequest`: the one Paul
  picked, else a notification's, else the oldest) on a card that says what approving does
  (`APPROVE_MEANS`), with Approve and "Not this one" (a reason, as the API requires); the rest are
  compact rows (`alsoWaiting`), and several at once sits behind "Decide several at once". Since
  slice 2b each request says who it is for (`whoFor`: the job's title and company as text, from
  `GET /approvals`; no line when unknown). Since slice 3 the Queue has keys, each the same as a
  visible button, decided only by `queueKey` (`src/approvals.ts`, plain code, tested): `a` approve
  and `n` "Not this one" only with focus on the card on a request Paul opened, `u` undo, `j`/`k`
  between rows (the arrows only once focus is on a row, so they still scroll the page); nothing
  while typing, held, with a modifier, mid-composition, busy, in the reason form or inside "Decide
  several at once". The key hint is hidden on a small screen that can't hover (NS-328 slice 4g): a phone has no keys, a zoomed computer does.
  Since NS-353 everyday items (the API's `routine`: an answer, a prep plan, a reply that is exactly
  a nudge) sit on one "Quick items" card (`DigestCard`, `splitRoutine`), decided together only
  through `POST /approvals/decide` with the same undo; an application or any other reply never
  joins it, and one Paul opens or a notification names leaves it for the one-by-one card. Its
  Approve waits until every drafted answer on it was shown (`digestActions`), and its list is
  `digest-rows`, which the row keys skip.
  Since NS-419 each card says why it needs Paul (`needLine`, from the API's `needs` codes; an
  unknown code is left out) with a risk badge in words (`riskOf`, `RISK_WORDS`, never color
  alone), and the rows are grouped by main reason (`groupRows`). "Approve all in this group"
  (never `.primary`) approves only `groupBatch`'s items through `POST /approvals/decide`, with the
  same undo; everything `batchItems` leaves out, and a career site's application, reads "Approve
  on its own card". It takes low-risk cards only and sends `batch: true`, as "Decide several at
  once" does, so the server's approve-alone checks run even for one card.
  Since NS-421 each group is ordered by `urgencyOrder` (the API's `urgency`: interview soon, then
  the company wrote today, then a fresh posting, then the rest) and an urgent card shows its reason
  as a badge in words (`urgencyChip`, from the browser's clock). An unknown reason is not urgent,
  and the order never changes what may be approved or how. The one-by-one card starts with the
  most urgent (`urgentFirst`; Paul's pick and a notification's come first, and with none urgent it
  is the same card as before).
  A notification's request waits behind "Show it" like any other. Every "Show
  the …" view puts its buttons in one `.preview-actions` row (Show or Hide, then Edit), and none of
  them is a `.primary`: Approve stays the card's one main button.
- Application statuses are shown only through `STATUS_WORDS` (`src/pipeline.ts`, UX-020): every
  ending but an offer reads "Closed" (UX-020, tokens.md). Status words are in sentence case and
  show in the body font (`.status-word`, NS-312), never like code.
- Passkeys (NS-178, ADR-0022) go through `src/passkey.ts` (`signInWithPasskey`, `addPasskey`),
  which takes the credentials container and fetch as arguments so tests need no browser. Adding
  one always asks for the sign-in key again; the key form stays on the sign-in page.
- Browser calls to the app's own API (`/api/*`) go through `apiFetch` (`src/client-fetch.ts`,
  NS-176): a 15 s limit. A POST that timed out may still have been applied, so its message is
  `TIMED_OUT_MESSAGE` ("may have gone through"), never "nothing was done". Resume imports use short status reads after acceptance.
- Account → Your resume (NS-452, `/settings/resume`) uses the root ResumeUploadProvider
  to keep progress and the in-memory selection across page navigation. Preserve document review
  before `POST /profile/resume-start`. Remember only a random upload ID in tab storage. Check
  `GET /profile/resume-status` after acceptance, a lost acknowledgement or a reload. Only a
  confirmed added or unchanged result means success. Recheck a broken connection without
  replaying the upload. No file content, names or results in browser storage.
- Account → Your details → "Your cover letter" (NS-390 slice 2a, `/settings/cover-letter`,
  `src/cover-letter.ts`) checks the file is a PDF under 5 MB in the browser (`letterProblem`),
  sends it once to `POST /profile/cover-letter`, words the answer (`letterResultWords`), and reads
  the stored day back from the API after a save (never a date made in the browser). It never shows
  the file's name or text.
  To approve's "Show the cover letter" (slice 2b-1, `app/approvals/cover-letter-preview.tsx`)
  shows a package's letter only from a `blob:` URL typed `application/pdf`, revoked on hide or
  unmount, as the resume preview does (an uploaded PDF may hold scripts); never a `data:` URL,
  storage or the page's URL.
- "Files this job asks for" (NS-374, #794 item 11, `app/pipeline/[id]/files-form.tsx`, words in
  `src/application-files.ts`) lists the job's uploads beside the resume and cover letter from
  `GET /applications/files` (labels already cleaned by `postingText`), checks a file is a PDF under
  5 MB (`fileProblem`), sends it only to `POST /applications/files`, and reads the stored day back
  after a save. It never shows the file's name or text. To approve names such files on the card
  (`sendsFilesLine`); "Decide several at once" never lists that package (`batchItems`).
- Account → How Northstar works → Job site accounts (NS-198) never shows an account email: rows are built field by field
  (`accountRows`, `noticeRows` in `src/accounts.ts`), and a notice's text is fetched only when
  Paul asks for it. A password shows only when Paul clicks "Reveal password" (NS-246): a fresh
  passkey check through `revealPassword` (`src/reveal.ts`, the API's `/vault/reveal` routes), held
  only in that row's component state, and cleared after `MASK_AFTER_MS` (30 s), on Hide or when he
  leaves the page (`startMaskTimer`). Never put it in storage, a cookie, the URL or a log.
  Since NS-322 slice 5 "Accounts you already have" (`app/settings/accounts/mark-mine-form.tsx`)
  sends a pasted link only to `POST /accounts/mine` (never opened by the browser) and words the
  answer with `markWords`; Paul's own account reads `YOUR_OWN_WORDS` and has no Reveal password.
  Since #794 Reveal password shows only where `GET /accounts`' `hasPassword` is true
  (`accountRows`' `reveal`); a check the API couldn't make reads as true, never hiding a password.
- An "Email reply" in the Queue (NS-237) shows its stored draft only when Paul asks ("Show the
  reply", the API's `GET /approvals/reply`), as plain text through `replyLines`: the recipient
  first, with the other-domain warning under it. An approve of a reply with no draft comes back
  `missing_draft` and stays in the queue; one to another domain is approved only on its own
  (`approve_alone` in a batch). Its Edit button (NS-203 slice 2) changes only the body, and only
  through `POST /approvals/edit-reply` after `editProblem`; a timeout says `TIMED_OUT_MESSAGE`,
  and a `409 not_pending` reads as already done (a second click, or a decision meanwhile).
  An edited request (NS-203 slice 3, the API's `edited`) reads "Edited by you" (`EDITED_MARK`), and
  its reply view says so in place of the cites line (`EDITED_LINE`): never claim the first draft's
  cites back Paul's own text.
  An "Application" in the Queue (NS-203 slice 5) shows its answers only when Paul asks ("Show the
  answers", the API's `GET /approvals/package`), as plain text through `packageLines`: labels and
  values only, never the contact details, resume or apply URL. Its Edit changes only text answers
  (a choice field says it isn't editable here), sends only the changed ones (`changedAnswers`)
  through `POST /approvals/edit-package` after `packageEditProblem`, and words the result with
  `packageEditResultWords`; the edited package then counts every answer as new.
  Since NS-318 it also shows the resume it sends, before its answers, only when Paul asks ("Open
  the resume", `app/approvals/resume-preview.tsx`, the API's `GET /approvals/resume`). The card
  illustrates a page using the job title and decorative lines without reading the file or personal
  details. Opening the card shows the PDF in
  a frame from a `blob:` URL of type `application/pdf`, made in that component and revoked on hide
  or unmount, never a `data:` URL, storage or the page URL; a link to open it in a new tab; and
  `changeLines` and `notClaimedLead` (`src/resume-preview.ts`) in words. Since NS-413 it also shows a
  badge only for each check the API says passed (`checkBadges`; a failed or unknown check gets
  none) and, behind "Where each line came from", each line with the resume lines it cites as text
  (`sectionHeading`, `sourceWords`), never an id. The job page (`/jobs/<id>`) shows the same
  preview for the resume the job sends now, through `GET /jobs/resume`. Since slice 2 the job page's "Change what goes on
  it" (`app/jobs/[id]/job-resume.tsx`, words in `src/resume-choices.ts`) reads the choices only when
  opened, sends ids only through `POST /jobs/resume/choices`, words each answer with `resultWords`,
  and says a package already waiting keeps the resume it was made with and can't have its answers
  edited after a save; a save makes the preview start over. Requirements are the API's
  `postingText` output, shown as text, never as HTML.
  Since NS-336 an any-career-site application (a general filler package) shows through the same
  "Show the answers": on the package read's 404 it reads `GET /approvals/generic-package` and words
  it with `genericLines` (`src/generic-package.ts`): the job site's host on its own line and that
  approving gives these details to it (ADR-0034 item 5), any account step, each box's label in
  quotes and what fills it, a contact detail or the resume named ("your email address"), never its
  value, then what later pages may use. An Oracle site's package (NS-391 slice 4b-1) also says,
  through `signatureLines`, that its last page signs the company's statement and the name
  Northstar signs with (Paul's own, as the API sends it), or that it stops before that page; never
  hide or shorten it. Since slice 4c the card itself says it without a click (`siteLines`, from
  `GET /approvals`' `site.oracle`), with what else the run fills. Since the security pass of 2026-12-10 it also says the statement's words are the company's own,
  to read on its site, and that the street typed into the site's address box reaches the site's own
  hints; never drop either line. Since NS-162 slice 3b it may also offer Paul's saved answers to
  sensitive questions as checkboxes (`LaterTicks`, `app/approvals/later-ticks.tsx`, from
  `GET /approvals/generic-package/tickable`, shown only when the list isn't empty; since slice 3c
  a banked answer's whole text too, as text only): "Add the
  ticked answers" sends only each value's id and the SHA-256 of the text shown (never the text)
  through `POST /approvals/tick-later`, worded by
  `tickResultWords`, and the edited request waits for his OK again, as after any edit. It has no Edit, and it is approved only on its own card
  (`approve_alone_site`). The card itself names the site and any account step without a click
  (`siteLines`, from `GET /approvals`' `site`), the host whole, never cut, and wrapped on a phone
  (`.who-for`). A site that can't be shown says it can't be approved here. An account step
  (NS-322) is worded as ADR-0039 item 1 asks (`siteLines`): the site, that the account gets an email address for this site (what the sign-up types),
  the site's terms accepted, the password kept safe (seen under Job site accounts), or a sign-in.
- The approve page (NS-325, ADR-0041 as Paul accepted it; `app/approvals/approve/`, words in
  `src/approve-one.ts`) never acts on load: any link can open it. It shows the job, what approving
  does and "Open the resume", then one `.primary` naming the job, which approves only through
  `POST /approvals/approve`. Signed out it asks for the existing passkey sign-in, which approves
  nothing. Only an `application_package` push gets "Approve" and "See it" (`pushActions`).
  An any-career-site application (NS-336) is never approved there: the page doesn't name its site,
  so the API answers `409 approve_in_queue` and the page sends Paul to To approve. Since NS-365 the
  same goes for a package sending an answer a rule banked: the page doesn't show its answers.
- A package whose application was once offered "apply on the job site yourself" (#794, the API's
  `byHandOffered`) shows `MAY_HAVE_APPLIED` on its card, is never in "Decide several at once"
  (`batchItems`; the API refuses a batch, `approve_alone_by_hand`) and is never approved from the
  notification's Approve page (`approve_in_queue`).
- A package sending an answer a rule banked (NS-365, ADR-0046) is approved only on its own card,
  once its answers are shown. `GET /approvals` marks it `readAnswersFirst`; the card says why
  (`READ_ANSWERS_FIRST`), and its Approve and the `a` key wait for "Show the answers"
  (`mayApprove`, `PackagePreview`'s `onShown`). "Decide several at once" never lists it
  (`batchItems`). The server holds the rule too: a batch is refused (`approve_alone_answers`), and
  a lone approve is refused (`read_answers_first`) until the API itself served its answers
  (`GET /approvals/package` or `/approvals/generic-package`, remembered 30 minutes in memory).
- An "Outreach" note in the Queue (NS-538, ADR-0085) shows only when Paul asks ("Show the note",
  `app/approvals/outreach-preview.tsx`, the API's `GET /approvals/outreach`), as plain text through
  `noteLines` (`src/outreach.ts`): who it goes to first, `GUESS_WARNING` under a guessed address,
  the subject, the note and a count of the lines it cites, never an id. Its Approve waits for that
  (`mayApprove`, `SHOW_NOTE_FIRST`; the API refuses it unshown, `read_note_first`), and "Decide
  several at once" never lists one (`batchItems`).
- "People to write to" on an application's page (NS-538 slice 4b-2,
  `app/pipeline/[id]/outreach-people.tsx`, words in `src/outreach.ts`) lists the people Paul picked
  from `GET /outreach/targets` (read apart, `Unreadable` when it fails), each address with its label
  (`targetLines`: "one you gave" or "a guess", ADR-0085 item 2), and adds, opts out and forgets only
  through `POST /outreach/targets`, `/outreach/opt-out` and `/outreach/forget`, worded by `addWords`,
  `optOutWords` and `forgetWords`. The form checks names and a plain address first (`addProblem`)
  and sends only `addBody`'s fields, `emailSource: "paul"`: an address Paul typed. Never send
  `pattern` for one he typed, or claim a guess here. The list shows on an ended application too,
  so people stay opt-out-able and forgettable (ADR-0085 item 3); only the form hides. Opt-out asks
  once more with `OPT_OUT_WARNING` (it can't be undone), Forget with `FORGET_WARNING` (a Gmail
  draft stays; an opt-out is forgotten too). No button is `.primary`.
  Since slice 4b-4 each person who hasn't opted out, on an open application, has "Draft a note"
  (`DRAFT_LABEL`), offered only when `GET /outreach/drafting` says `on` (a failed read offers
  nothing). It posts only `{ targetId }` to `POST /outreach/draft` on Paul's press, waits
  `DRAFT_TIMEOUT_MS`, words the answer with `draftWords`, and links to the note in To approve only
  through `draftedHref` (a checked id). It never says a note was sent.
  Since slice 4c-1 each person also has a button for each outcome not yet recorded
  (`OUTCOME_BUTTONS`: replied, referred, introduced), posting only `{ targetId, outcome }` to
  `POST /outreach/outcome`, worded by `outcomeWords`, and their recorded outcomes as lines
  (`outcomeLines`) from `GET /outreach/outcomes`, read apart (a failed read shows none).
  Since slice 4c-3b each person who hasn't opted out, on an open application, also has "Draft a
  follow-up" (`FOLLOW_UP_LABEL`), posting only `{ targetId }` to `POST /outreach/follow-up` on
  Paul's press and worded by `followUpWords`. The server decides whether it is time (a week after
  the first note reached his drafts, one per person, not after the company wrote back) and the
  page only words its answer; it never says a follow-up was sent.
- An "Answer" in the Queue (NS-281 slice 3b) shows its stored draft only when Paul asks ("Show
  the answer", `app/approvals/answer-preview.tsx`, the API's `GET /approvals/answer`), as plain
  text through `answerLines` (`src/answer-draft.ts`): the question, the answer, any longer version,
  whether it is reused, and counts of what it cites, never an id. An approve of an answer with no
  draft comes back `missing_answer` and stays in the queue. Since #794's audit an answer is approved only once "Show the
  answer" ran (`mayApprove`, `READ_ANSWER_FIRST` on its card; the API refuses it unread,
  `read_answer_first`), and "Decide several at once" never lists one (`batchItems`). Since NS-203 slice 6 its Edit (on the
  card and on the Quick items card) changes only the answer's text, through
  `POST /approvals/edit-answer` after `answerEditProblem`, worded by `answerEditResultWords`: the
  saved words are Paul's own answer, waiting for his OK, and the queue reloads. An answer Paul
  typed himself (NS-341, `writtenByYou`) reads "You wrote this answer yourself." in place of the
  cites line: never claim it cites anything. An answer for this application only (NS-374 item 10,
  kind `this_application`) reads "The job's question: …" with the employer's words as text only
  (the API removes hidden characters) and says it won't be reused.
- Typing an answer (NS-341, `/pipeline/<id>/answers`, `src/typed-answer.ts`): the questions come
  only from `GET /applications/questions`, in the known question's own wording (never the
  employer's label, except for a question no known question matches, NS-374 item 10: the job's
  own words, hidden characters removed by the API, shown as text only; its answer is for that
  application only and never reused), and an answer is saved only through
  `POST /applications/answer`, which files it for Paul's OK in To approve. The page says so; nothing is saved for later forms until he
  approves it. The application page links to it from "answer N questions" (`needsLinks`).
  Since #794's choice-exit follow-up the same read's `settings` (setting keys and why, never a
  label or value) lists "Answers to add in Settings" on the application page through
  `missingAnswerRows` (`src/answers.ts`): each in the form’s own question words, linked to
  `/settings/answers#answer-<field>-question`; an unknown key or reason is left out.
- The run inspector (NS-154) fetches a feed line's run (`GET /feed/run`) only when Paul asks, and
  shows it as plain text through `src/run.ts` (`callLine`, `totalsLine`).
- Pipeline filters (NS-207) live in the URL (`parseFilters`, `filterQuery` in `src/pipeline.ts`)
  and are applied by the API, never only in the browser.
- Activity opens with the current mode and shortcuts for Strong matches, In queue, Sent
  and Needs you. Use a dash for an unavailable count. Keep unbuilt features off the list
  (NS-296). The Needs you shortcut sums approvals and handoffs from whichever lists were
  readable. The Applications group's Needs you count covers applications only (`segmentCounts`).
  Keep "Get started" inside "Setup & notifications". `todaySetup` in `src/setup.ts` uses
  yes-or-no facts from `GET /setup`. Since NS-377 the checklist also covers what still
  blocks sending, so it never reads as done while nothing can be sent.
  The notifications button follows this browser's state (`pushControl`, `pushedHere` in
  `src/push.ts`). When `GET /push/key` returns a null `publicKey`, hide both the button
  and the checklist step. Since the first-run pass, `setupChecklist` asks only for what the
  app can't know and never shows a command. Keep optional connections to Gmail and Calendar
  and optional notifications in `optionalSteps`, separate from the main button.
  Daylight (NS-440) keeps the next action from NS-328 slice 4l above discoveries.
  Since NS-450, `setupDestination` reuses each required step's destination for Finish setting up.
  Required setup help stays outside disclosures so note-only steps always have a visible target;
  only optional setup folds under Setup & notifications. Server facts still decide completion.
  Show "Up next" with the page's one `.primary` when `todayMain` points somewhere other
  than Jobs. Keep time-limited Undo, "Finish it yourself", "Needs your attention" and
  approved work waiting to send outside the folds. Give an unreadable handoff list its
  own card. "Finish it yourself" (formerly "Needs your hands") uses `handsIntro` (NS-431)
  to distinguish person checks and warn when an application may have gone out.
  "Fresh matches" shows up to three strong matches from the last 30 days without applications,
  in freshness × fit order (`newestMatches` in `src/activity-feed.ts`), then "See all your jobs".
  Keep the NS-366 application segments (Sent, In queue, Needs you) in Applications. The
  other expandable groups are "This week & results" (`ThisWeek` uses the browser's clock),
  "Activity history" and "Setup & notifications". Only one group opens at a time.
- The peek drawer (NS-366, `app/peek-drawer.tsx`, `src/peek.ts`) is a native modal `<dialog>`
  (Escape and a Close button close it; an action closes it too). It reads only
  `GET /applications/timeline` and, when the application waits on questions,
  `GET /applications/questions`, and offers only what the app already has (`peekActions`): its own
  pages, To approve, Finish it yourself, the job posting through `safeHref` (new tab,
  `noopener noreferrer`) and the typed-answer form, which files for Paul's OK in To approve. It never
  approves or sends. A row opens it on a plain click only (`opensPeek`); a modified click follows the
  link. Applications' Live view (`src/applications.ts`) counts only what Northstar is moving now
  (`workingCount`) and draws at most `MAX_MARKS` marks on fixed CSS places, never inline styles.
- Pipeline metrics (NS-208, `/pipeline/metrics`, `src/metrics.ts`): every rate shows its count,
  and one with too few data points reads "3 of 5, too few yet for a percentage", never a
  percentage (DX-003, NS-312).
  Since NS-509 it also has "Where your search loses people" (`diagnostics-section.tsx`, words in
  `src/search-diagnostics.ts`), read apart from `GET /pipeline/diagnostics` so it fails alone. It
  words every code itself and leaves an unknown one out. A thin step reads "Too few yet", and the
  screening-filter note shows only when the API's `knockout` says so; never a threshold of the
  page's own. Its lines are built from numbers, so its test runs `tooHard` over every one.
  Since NS-547 it also has "How long sending takes" (`latency-section.tsx`, words in
  `src/submission-latency.ts`), read apart from `GET /pipeline/latency` so it fails alone: each way
  of sending (`TIER_WORDS`) and each job site Northstar knows well (`SITES`; a company's own site is
  never named) with the usual time and nine in ten, in words (`durationWords`, never seconds). A
  group the API marks not `enough` reads "too few yet", the API tier reads `NO_PATH`, and an
  unknown code is left out.
  Since NS-568 it also has "Time to apply" (`time-to-apply-section.tsx`, words in
  `src/time-to-apply.ts`), read apart from `GET /pipeline/time-to-apply` so it fails alone: the
  wait for Paul's OK first, under its own heading (`approvalRows`: all, his own, a rule's; and
  `waitingLine`), then the other stages (`STAGE_WORDS`; an unknown stage is left out), times in
  words (`hoursWords`, never hours as a number with "h"), "too few yet" below the minimum.
- The public Career DNA preview (NS-540, ADR-0086 items 8 and 10, `/try/career-dna`, words and
  checks in `src/try-dna.ts`) is the one page besides sign-in a visitor sees signed out (`NO_NAV`):
  outside AppShell, it reads no session and nothing of Paul's. It says what happens before the
  upload (`CONSENT_LINES`) and needs the box ticked; it checks the file (`fileProblem`: PDF or
  Word, 2 MB) before it sends it once to `POST /api/try/career-dna` on the visitor's press, parses
  the answer strictly (`PreviewBody`: names and bands only) and words every refusal by its code
  (`answerOf`), never the code. The file stays in that component only: never storage, a cookie or
  the URL. "Save it" links only to the landing site's waitlist (`waitlistHref`, https only, from
  `NORTHSTAR_WAITLIST_URL`; no link when unset), in a new tab so the report isn't lost; nothing
  carries over. Its upload waits `UPLOAD_TIMEOUT_MS`, and a timeout says `TIMED_OUT_LINE`, not
  `TIMED_OUT_MESSAGE`: nothing is kept, so "reload to see where things stand" would mislead. Its
  files never read a session or use browser storage (`try-page.test.tsx`).
- "Help with applications that stopped" on Status (NS-550 slice 2, ADR-0089,
  `app/health/failure-evidence.tsx`, words and checks in `src/failure-evidence.ts`) is a folded
  card with one button (never `.primary`) that posts only to `POST /evidence/export` on Paul's
  click, saves the answer only when it is the evidence file (`fetchEvidence`), word for word so its
  hash still checks out, from a `blob:` URL revoked after the click (never a `data:` URL, storage
  or the page URL), and says how many stops it covers (`evidenceSavedWords`). The page never shows
  the file's contents.
- Growth plan under Career DNA (NS-214, `/grow`, `src/grow.ts`) shows each track's figures through `trackCard`
  and a review through `reviewLines`, every status in words and no guilt copy (UX-032: never
  "missed", "behind" or a broken streak). A check-in form keeps one idempotency key until a save
  succeeds, so a double submit stores one.
  Since NS-324 "Your skills and projects" (`/grow/tracks`, `src/grow-tracks.ts`) edits the
  tracks and the planner's settings, and Grow has "Plan my week". The page checks each card in
  plain words (`trackProblem`) and never shows a track's key; the API checks the list again with
  the command's own parser and names a refused card by its place only.
  Since slice 2a "Work since your last job" (`/settings/work`, `src/work-settings.ts`) edits
  Paul's independent work the same way (`entryProblem`; the API names a refused card by place) and
  shows the 20-second answer the API builds; it never shows the parser's words.
  Since slice 2b "Your past jobs" (`/settings/facts`, `src/facts-settings.ts`) edits the official
  employment record the same way (`positionProblem`), keeping a stored day until another month is
  picked (`pickMonth`).
  Since slice 2c "Your one-line summary" (`/settings/thesis`, `src/thesis-settings.ts`) shows the
  resume's lines as ticks (their ids only as form values, never on screen) and words each problem
  kind the API names (`thesisSaveWords`), never the word that failed.
  Since NS-231 it also shows "Your LinkedIn headline" (`HeadlineCard`): the API's `headline`, word
  for word, with a Copy button only when `ready`, saying Northstar never changes LinkedIn; a
  `stale` one says why and offers no Copy.
  Since slice 3 "How you write" (`/settings/voice`, `src/voice-settings.ts`) holds Paul's pasted
  writing in the form only while it is sent (never storage), clears it after a measure, shows the
  guide as sentences from the numbers (`guideLines`) and the phrases as ticks, and names a refused
  piece by the box Paul sees (`boxOf`).
  Since slice 4b "Your stories" (`/settings/stories`, `src/stories.ts`) runs the story interview
  over the API's `/profile/interview/*` steps: it sends only Paul's answers and ids, never story
  text (the API saves only the draft it checked), asks the script in its own words
  (`SCRIPT_WORDS`), shows a draft's quotes under each part, and words every refusal
  (`stepProblem`, `rejectedLines`), never a code or the check's own text.
- "Needs your attention" (NS-215 as Stuck work, renamed in NS-292) uses `StuckWork`
  (`app/health/stuck-work.tsx`) on both Activity and Status since #1067. Hide the card when
  empty unless it has feedback. Show an unreadable list separately. On Status it precedes
  "Pause or resume", followed by folded background steps and AI costs.
  Use `letterLine` in `src/dead-letters.ts` for the kind, attempts and reason, never the raw
  subject or message content. Show time in the browser. When the API supplies an application, use
  `letterApplication` for the title, company and application link. Otherwise use the kind's
  `letterFix` where available. Keep the visible legend and name each icon button for its
  action and target. Try again, Stop trying and I'll do it myself (NS-328) post only through
  `POST /dead-letters/resolve`. Show `nextStep` on success and refresh the list on success or
  `already_resolved`. A new producer's kind needs its own words.
  Status's headline counts them too (`statusView`'s `stuck`, the 2026-12-10 click-through): it
  never says "Everything is working." above a stuck item. Since then the API's `GET /system/health`
  folds them into its overall level too (`stuckCount`, `countOpenDeadLetters`: degraded while any
  wait, or while the count can't be read), so the nav's dot
  on every page never reads "All working" while one waits.
  Since #794 Status also points to what the "needs your attention" push counts but other pages
  decide (`elsewhereLines`, `src/status-elsewhere.ts`): applications stopped for Paul (not those
  in To approve) and emails that may change an application, from `GET /applications` and
  `GET /inbox/status-proposals`, each linked to its page; an unreadable list adds no line. Above
  such a line, with every part working, the headline reads `WAITING_ELSEWHERE`, never "Everything
  is working.".
- The Inbox (NS-165, `/inbox`, `src/inbox.ts`) shows Gmail ids, counts, steps and flags only:
  subjects, senders and bodies are never stored, so never fetch or show them. A thread's link is
  shown only when `safeHref` passes and it points at `https://mail.google.com/`.
  A thread whose newest decided message was verification mail left alone (NS-271, kind
  `verification`) reads "Email with a code or sign-in link, left alone".
  A thread's recruiter grade (NS-238) shows as words through `gradeWords`, with every reason
  (UX-014); an unknown reason code is left out, never shown raw. A letter always comes with its
  meaning (`letterWords`: "Good fit (B)", NS-328 slice 4g), in the grade, Paul's own and the picker.
- "AI help costs" (NS-219 as Model spend, renamed in NS-292; on `/health`, `src/spend.ts`) shows spend against each cap and every
  paused kind of work in words (`spendView`), from the API's `GET /system/spend`, whose paused
  list comes from `pausedPriorities`, the gateway's own rule. Unreadable spend says so, never
  "nothing is paused". Since NS-362 it also lists each route's spend in the route's own words
  (`ROUTES`; an unknown route is "Other AI help", never its code), and a route its own daily limit
  holds is a paused line.
- The Career DNA report (NS-130 slice 8, `/career-dna`, `src/career-dna.ts`) is read-only.
  Show each band in words with its evidence count in "Strength breakdown" and the report's
  own changes in "What changed" (`changeSummary`). Never fetch or show atom or story text or
  IDs here. Keep report, directions, overlooked strengths and jobs reads independent.
  "Top roles" and "Next steps" use `GET /career-dna/directions` (slice 9, `directionRow` and
  `gapLine` in `src/career-directions.ts`). Show up to four roles in API order. Each ring
  represents required skill coverage across the role's jobs, with a dash for unknown coverage.
  Open details in a native `Sheet` dialog with a link to Jobs filtered by role. Treat posting
  content as untrusted text even after the API's `postingText` cleanup.
  "Build new skills" opens "What to build next". Since slice 14, offer "Make it a growth
  track" only when `trackFromGap` returns a valid-length name. Never use `.primary` for it.
  Store only on Paul's click through `POST /growth/tracks/add`. Use `addTrackWords` for
  the result. The API checks the name with the tracks file's own parser.
  "Review your resume" (slice 15, `src/career-overlooked.ts`, `overlookedRow`) opens
  "Strengths missing from your resume" from `GET /career-dna/overlooked`. Show each
  strength's name and how many LinkedIn and website lines back it, never the lines or their ids.
  The decorative orb conveys no score. The SVG radar (slice 13, `app/career-dna/dna-chart.tsx`,
  `src/career-dna-chart.ts`) plots bands at equal intervals with insufficient evidence at
  the center. Each point links to its `stack-table` row (`rowId`). Keep the table available
  when one or two dimensions prevent drawing a shape. The solid current report can
  be compared with the optional dashed previous report. The toggle hides only the overlay.
  No share, download or "Coming soon" on the page (Paul, 2026-12-02).
  The share card (NS-525, ADR-0081) lives apart, on Account → "Career DNA card"
  (`/settings/card`, `app/settings/card/share-panel.tsx`, words in `src/career-dna-share.ts`):
  ticks for what the card may show (all off); "Ask to share" files a request for Paul's OK in To
  approve through `POST /career-dna/share/request` and shares nothing; Publish (`/share/publish`)
  shows the link once and never again; "Take the card down" (`/share/revoke`) asks once more and
  is never refused. No page offers the `share_card` switch until a hosting ADR (ADR-0081 item 12).
  To approve shows the stored card ("Show the card", `app/approvals/card-preview.tsx`) and its
  Approve waits for that (`mayApprove`); "Decide several at once" never lists it (`batchItems`).
  The link is the API's own `/p/<token>` (`webConfig().apiOrigin`): Next never proxies `/p/`,
  since its proxy error logs the full target (ADR-0081 item 6). The page's own Unreadable state
  keeps a "Take any live card down" button.
  "Job requirements" uses `GET /jobs` in fit order. `jobBars` (`src/dna-requirements.ts`)
  skips missing or invalid `why.mustHave` counts and zero totals. Use one scale for matched
  above and missing below, one pair per posting. Show the selected employer, title and counts
  together. Support pointer selection, keyboard range input and previous/next buttons.
- Jobs (NS-130 slice 10, `/jobs`, `src/jobs.ts`) owns the scan controls since #1067.
  `ScanStatus` (`app/scan-status.tsx`) checks `GET /system/manual-scan` on mount and on tab
  return. While visible, poll it every 10 seconds with `GET /system/loops` at rest and
  every second after the previous read during a scan. "Check now" requests due boards and a
  separate 30-day Gmail search for LinkedIn job alerts through
  `POST /system/manual-scan`. It hands the extension nothing: nothing loads LinkedIn in the
  background (ADR-0077). A 409 joins the existing check. Let people pause the radar animation without interrupting the check.
  Refresh the visible rows when links or job details arrive, even at a stable count. Keep existing
  rows during slow or failed reads. Refresh Jobs after every run, including a partial
  failure. "Scan details" opens Status.
  Show recent strong matches through `jobRow`. Apply age, role, source and fit filters before
  pagination. For a recent LinkedIn alert, keep the linked employer’s grade visible
  regardless of fit. Other older jobs and suggestions have their own views. When
  the posting has no date, label the fallback age as "First seen". Use only `safeHref` for posting links (new tab,
  `noopener noreferrer`). Give the fit reason in words through `reasonWords` (UX-014; an unknown code is left out, never shown raw). The order and
  the role filter are the API's (`GET /jobs`), never the browser's. Titles, companies and places
  come from postings: text only. Since slice 11 each job's why shows under its score through
  `whyLines` (codes in words, an unknown one left out): the checks, must-haves backed of total and
  the unmatched must-haves the API sends. Never show which atom backs a requirement or Paul's
  dealbreaker words on the page; `jobs why <id>` keeps those.
  Jobs offers "Add a job" in a disclosure. Activity also offers `AddJobForm` under
  "Setup & notifications" when the feed is readable and empty. Since NS-323 the form saves
  only through `POST /jobs/add` and words the answer with `addedView` (`src/add-job.ts`).
  Never fetch the pasted link from the browser or show the server's ingest reason.
  Jobs combines personal saves in every state with matches and unremoved drafts before
  pagination. Label only explicit saves "Saved by you". Use `focus` and `jobAnchor`
  to link to the correct page and row from "See it in Jobs" (`jobHref`).
  A draft's row (slice 3) fills its title and company only through `POST /jobs/fill`, checked
  first by `fillProblem` and worded by `fillResultWords`, then reloads to show where it stands.
  A job at a company Paul already applied to (NS-354, the API's `appliedAtCompany`) says
  `APPLIED_AT_COMPANY` and keeps "Prepare an application": his pick is the override.
  A job that looks like the same role as one he already applied to (NS-409, the API's
  `duplicateOf`) says so on Jobs and its own page (`duplicateLine`), naming that job as text and
  linking to its application; the company line steps aside, and "Prepare an application" stays.
  Since NS-405 (slice 1) each job has its own page, `/jobs/<id>` (`src/job-page.ts`), from
  `GET /jobs/detail`. It shows the description as plain text lines only (never HTML: posting text
  is untrusted), the pay only as `payWords` states it (never a guess; `NO_PAY` when the posting
  states none), and the application's status only through `STATUS_WORDS`. A job's title on Jobs,
  a new match on Activity and the peek drawer's "See the job" link there (`jobPage`); the
  posting's own link is a separate "Open the job posting".
  Since slice 2, `QueueActions` (`app/queue-actions.tsx`) offers removal for `inQueue`
  applications on the application page, job page and Queue. Offer priority only while
  `mayStar` (`src/queue-actions.ts`) allows it.
  Use a star with `aria-pressed` and a circled minus. The filled yellow star is the queue
  row's sole priority marker. Keep accessible names for both controls. Star and removal
  go only through `POST /applications/keep` and `POST /applications/remove` and are
  worded by `keepWords` and `removeWords`, never a code. Remove asks once more before it acts.
  Since NS-417 its undo, "Put it back" (`PutBack`), goes only through
  `POST /applications/put-back` and is worded by `putBackWords`. It shows right after a removal
  (in the Queue view, under the list's one removal line, the row leaving at once) and on
  a page only while the API's `canPutBack` says so; never for a job withdrawn another way.
  Since slice 3 Applications has a Queue view beside Live and List (`queueRows`): the order is the
  starter's own (starred, then freshest being prepared), then those waiting for an OK; never an
  order the server doesn't follow. Since NS-431 it has two parts (`queueSections`): "In queue"
  and "Needs you", each exactly its chip's bucket (`segmentOf`), so the counts agree; a job-site
  stop shows under Needs you with no Star or Remove. After a good reply Star, Remove and Put it
  back show at once (`withLocalChanges`, `afterPutBack`; `QueueActions`' own `keptNow`), and the
  next read from the server takes over. Put it back's answer replaces the removal line.
  Since NS-431 the application buckets agree across Activity's Applications group, the chips, the Live view's amber
  marks and its line (`liveTone`: waiting for Paul's OK is "needs" too) and Status's line
  (`stoppedForYou`). A queued application whose pipeline pool isn't beating reads "Waits until
  Northstar is running" (the API's `not_running`), never a working step.
- "Your results" on Activity (NS-414, `src/results.ts`) comes from the API's
  `GET /pipeline/results`, read apart so it fails alone: this week's counts (`weekLines`), the time
  saved only as an estimate with its figure (`savedLine`; never as a measurement), who heard back
  and was asked to interview by job site and by resume (`resultRows`, `rateText`'s "too few yet"
  rule; an unknown resume code is left out) and one next step (`resultsNext`, a `PillLink`, never
  `.primary`: Up next keeps the page's one).
  Since NS-425 it shows only once an application went out (`showResults`), counts the built-in
  rule as a rule (`anyRuleOn`, and `operatingMode`'s `profileOn`), and without Gmail connected and
  working never shows a reply or interview count of 0 (a count above 0 is real and shows): it
  reads "connect Gmail to see this"
  (`repliesState`; on the metrics page `stageCount`), and the card's one step goes to Gmail or,
  with emails to decide, the Inbox (`repliesNote`). Unknown setup keeps the numbers: never say
  Gmail is off without knowing. Before a resume, the jobs wanted and somewhere to look exist, the
  jobs section says so (`noMatchesLine`), never "No new matches yet".
  Since NS-432 its step goes to "Finish it yourself", then To approve, while either waits
  (`resultsNext`' `waiting`; a count it couldn't read never counts).
- One meaning per word (NS-432): "Sending applications" names only the `auto_apply` switch;
  Account's rule row is "Sending without asking" and the setting is "Send applications you
  approved". A "Finish it yourself" card has one main step (`splitActions`, the first of
  `cardActions`) and the rest under "Other options" (a `.fold`), and offers Pre-fill only while
  `GET /handoffs`' `extensionReady` is true (a required argument of `handoffCards`). A card that
  may have gone out, or whose page changed, keeps its steps and the pages to check in view
  (`cardSteps`). Its stop words (`REASONS`) are a copy of the feed's
  `HANDOFF_STOP_WORDS`, held by `handoff-words-parity.test.ts`. A fit with checks it couldn't
  make says how many (`fitWords`' `why`), never a bare 100. `new_form` is medium risk.
- Interviews (NS-240 slice 5, `/interviews`, `src/interviews.ts`, under Inbox) shows each
  detection in words (`interviewRow`): the format, the job's own title and company, the time and
  an interviewer count, never an invite's title, an address or a name. A waiting one reads "Not
  verified" (an invite isn't authenticated) with Confirm and Dismiss through
  `POST /interviews/decide`; neither choice moves a status, and the page says so in its intro and
  after a choice (`decidedMessage`, in one message area that stays mounted).
  Since NS-283 slice 3b a confirmed interview has "Show the brief" (`hasBrief`,
  `app/interviews/brief-preview.tsx`), fetched from `GET /interviews/brief` only when Paul asks and
  shown as plain text through `src/interview-brief.ts` (`briefIntro`, `briefSections`,
  `sourceWords`, `briefProblem`): never an id, the site's address or a server code.
  It is an inset panel on the NS-366 design (`.brief` in `globals.css`): each line a tile with its
  sources under it, and the short lists of names (other jobs, tools) as chips (`chips`).
  Since slice 3c an open brief has "Read the company's website" (`REFRESH_LABEL`), which posts to
  `POST /interviews/brief/refresh` with a 130-second limit (`SITE_REFRESH_TIMEOUT_MS`), replaces
  the brief with the answer (`RefreshedBody`), and says in the intro whether the site was read or
  why not (`briefIntro(brief, site)`, `siteWords`). A press with no saved address links to
  Account → How Northstar works → "Company web addresses" (`refreshLink`, NS-369). That page (`/settings/domains`) has
  one card per company, with its saved addresses, Remove, and a box to add one. Each answer is
  worded by `domainWords` (`src/company-domains.ts`).
  Since NS-404 slice 2 that page first lists the addresses Northstar suggests
  ("Is this the company's address?", the API's `suggestions`, Unreadable when null), and Activity
  shows up to `ACTIVITY_SUGGESTIONS` of them after "Your applications" (nothing when unreadable).
  Each is one line (`suggestionQuestion`, `suggestionSource`) with Yes and No (`SuggestionSection`,
  never `.primary`), answered only through `POST /settings/domains/answer` and worded by
  `answerWords`. Nothing is saved before Paul's Yes; never add a domain from the browser another
  way.
  Since NS-283 slice 6 an open brief has "Summarize it" (`SUMMARIZE_LABEL`, never `.primary`) only
  when the API says `canSummarize`. It posts to `POST /interviews/brief/summary` only on Paul's
  press (`SUMMARY_TIMEOUT_MS`) and shows "In short": each sentence with the brief lines it cites
  under it, word for word, as the API answers them (never matched by number to the brief on
  screen) (`summaryView`); a sentence with no cited line is never shown,
  and a new brief (after reading the website) drops the old summary. Answers and refusals are
  worded by `summaryView` and `summaryProblem`, never a code.
- A prep plan in the Queue (NS-241 slice 6, rendered on each `prep_plan` item through
  `hasPlanPreview`) shows only when Paul asks ("Show the plan",
  `app/approvals/prep-plan-preview.tsx`, the API's `GET /approvals/prep-plan`), as plain text
  through `prepPlanLines` (`src/prep-plan.ts`) in the browser's own time zone: the interview, then
  each block in time order, and the reschedule line when the interview moved. It decides nothing:
  approving stays the queue's own buttons.
- The Inbox's confirm queue (NS-262) links or dismisses a thread only through
  `POST /inbox/decide`. The choice of application comes from `GET /inbox/link-targets`; when it
  can't be read there is no Link choice, never a guessed one. The answer is worded by
  `decidedMessage` and `decideProblem` (`src/inbox.ts`), and a linked thread reads "Linked by you".
- The Inbox's "Did this email change anything?" group (NS-321 slice 2) lists the API's
  `GET /inbox/status-proposals`, read apart so it fails alone, through `proposalRows`: the job,
  the email's kind, what it may mean (never "rejected": a closed application is neutral) and why
  Northstar asks (an unknown reason says nothing), and where it stands now when it moved on since
  the email came (`movedOn`). "Yes, move it" sends the status the row shows, and both choices go
  only through `POST /inbox/status-proposals/decide` (`app/inbox/proposal-actions.tsx`), worded by
  `proposalDecided` and `proposalProblem`; the row stays with its words until the next visit.
- Paul's regrade of a recruiter email (NS-238 item 3) goes only through `POST /inbox/regrade`. The
  Regrade picker shows only on a graded thread and starts at his own letter, else the system's; it
  records his letter and nothing else (`regradedMessage`, `regradeProblem` in `src/inbox.ts`).
- Notifications (NS-193 slice 2, ADR-0032) go through `src/push.ts` (`enablePush`,
  `disablePush`), which takes the service worker container, the permission request and fetch as
  arguments, and the API's session routes (`/push/*`). The service worker (`public/sw.js`) shows
  only a known push's fixed words (a copy of `pushWords`, checked by a test in `packages/domain`)
  or a generic line, never text from a push, and a tap opens Activity on this origin, never a URL
  from the push. It caches nothing and handles no fetches. Since NS-204 an approval push (a
  request id and kind code) opens `/approvals?request=<id>`, built from the checked id only (the
  worker's `path`, `pushPath` in `packages/domain`): the Queue puts that request on its card
  behind "Show it" (`focusRequestId`, `focusLine`; nothing ticked) and never decides it. A push never approves by itself: Paul approves in
  the Queue, signed in, through `POST /approvals/decide`, or, since NS-325, from an application
  push's "Approve" button, which only opens the approve page (see that bullet). Every other push
  has no buttons. Since NS-204 slice 2 the overflow push (`approvals_waiting`, a count only) opens
  `/approvals`; `notificationclick` takes only `/`, `/approvals`, `/approvals?request=<uuid>` and,
  from "Approve" only, `/approvals/approve?request=<uuid>`. Since NS-353 the day's quick-items push (`quick_items`,
  a count only, its words a copy of `pushWords` held by the parity test) opens `/approvals` too.
  Since NS-374 item 23 an application sent (`applied`, an id only) opens `/pipeline/<uuid>` and a
  company's reply (`reply`, an id and an `about` code; never "rejected") opens `/inbox`, and
  "needs your attention" (`attention`, a count only) opens `/health`; those three are the only
  other paths `notificationclick` takes. Since #794 a company confirming an application
  (`confirmed`, an id and `checked`) opens `/pipeline/<uuid>` when checked and `/inbox` when only
  an email may confirm it, whose words say "may": never claim a confirmation Northstar didn't check.
  Applications' Confirmed chip (`inChip`, `src/applications.ts`) lists the Sent applications a
  company confirmed; they stay under Sent too, so Sent's number matches Activity's.

- Jobs uses direct=true for **Employer boards only** (ADR-0060). Keep role
  and strong filters when querying, and explain the limits of configured feed coverage.
  Use `jobSearch` for both page links and live reads. Keep browsing choices when
  paging, reset the page on a change and keep keyboard focus on the sort selector
  when it changes. Offer Unscored only in views that can include ungraded jobs.

- Jobs → For you includes only alerts with a validated employer link.
  Deduplicate and filter before pagination. Both the Recent endpoint and the legacy
  /jobs/linkedin read are owner-only. Show the email date without a score or queue
  button until a job is linked. Use the same JobListItem for scored alerts, ordinary
  jobs and saved jobs, with a grade, match evidence, linked title and preparation.
  Use **Open posting** and omit manual link prompts.
  Count usable links separately from Gmail progress. Never expose a scan ID in status.
  Keep message IDs, raw cards, headers, bodies and tracking URLs out of API
  responses. Never prefetch external postings.

- "Where recruiters can find you" (NS-555, `/settings/footprint`, words in `src/footprint.ts`) lists
  the API's `GET /profile/footprint` rows in the API's order (packages/domain's priority), each
  site's status in words (`STATUS_WORDS`), "Set up once" where it applies, and its link only
  through `safeHref` (new tab, `noopener noreferrer`). A row's form saves only through
  `POST /profile/footprint`, worded by `saveWords`, never `.primary`. `SITE_WORDS` is held to the
  domain's sites by `footprint-parity.test.ts`; an unknown site is left out. It is apart from the
  profile grade's page (NS-554).
  Since NS-559 (VIS-003) "Your profile kit" sits above the list (`app/settings/footprint/profile-kit.tsx`,
  words in `src/profile-kit.ts`), read apart from `GET /profile/kit`: the approved summary as the
  headline with which sites it fits (`fitLines`, never a cut-down headline), a short and a longer
  bio, and the links block built in the browser from the checklist's rows (`linksBlock`, https
  only), each with a Copy button (never `.primary`). With no summary, or a stale one, it links to
  "Your one-line summary". Nothing is posted anywhere.
  Since NS-560 (VIS-004) "Link your profiles together" (`app/settings/footprint/same-as-card.tsx`,
  `src/same-as.ts`) builds, on the page's server render, a schema.org Person snippet for the candidate's own
  website: `url` the saved website link, `sameAs` every other set-up site's https link in order,
  `name` from `GET /settings/contact` only when both parts are plain text (else left out, never
  guessed). Its JSON escapes `<`, `>`, `&`, U+2028 and U+2029 so a saved link can't close the
  script tag. With no website or no other profile it says what to save first. A Copy button only
  (never `.primary`); nothing is written to the website.
  Since NS-561 (VIS-005) "Search yourself" (`app/settings/footprint/self-search-card.tsx`, words in
  `src/self-search.ts`) offers a Google search and a LinkedIn people search for the candidate's
  quoted name and first saved job title (`searchLinks`, encoded), as plain links opened in a new
  tab on their own click (`safeHref`, `noopener noreferrer`): Northstar never runs a search or
  reads a result (ADR-0003, ADR-0077). With no saved name it links to Contact details instead.
  "I looked" (never `.primary`) posts only to `POST /profile/self-search`, and `lastLine` words
  the API's `lastCheckedAt` and `due` (30 days, the server's clock), never guilt copy.
- Warm paths in the queue (NS-570, OUT-003, words in `src/warm-queue.ts`): Applications' Queue
  view reads `GET /network/queue` apart (counts by application, never names; a failed read flags
  nothing) and shows "You know N people there" on a row with anyone. While `GET /outreach/drafting`
  says on, the row adds "Ask them first", a link to that application's "People to write to"
  (`askFirstHref`, `#outreach-people`), where Paul picks a person and an address. Nothing drafts,
  files or sends from the queue: imported people have no address (ADR-0082).
- The Profile grade's text fixes (NS-558, GRD-003, words in `src/profile-copy.ts`): the About and
  README fixes offer "Draft it" (`DraftFix`, never `.primary`) only while
  `GET /profile/grade/drafting` says on (a failed read offers nothing). It posts only `{ kind }` to
  `POST /profile/grade/draft` on Paul's press, shows the copy as text with Copy and how many items
  it cites (`citesLine`), and words each refusal with `draftProblem`. The copy lives in that
  component only: never storage, the URL or a log. The headline fix links to the saved summary's
  page (`HEADLINE_HREF`), never a second copy of the headline.

## NS-451 preference choices

`/settings/jobs` uses `PreferencePicker` for specific jobs and places. Common choices work
immediately. A page-scoped Web Worker searches the bundled O*NET, Census and GeoNames
catalogs. Keep queries local. Use aliases, spelling variants and state codes only for lookup.
Preserve saved text, custom input and removable chips. Suggestions never select themselves.
Keep keyboard focus on the combobox and the active choice stable when more results arrive.
Save includes pending input and freezes fields while waiting; failure keeps edits on the page.
Arrays reach `applyPreferenceItems` without comma splitting; scalar fields retain CLI validation.
A place is a literal phrase, never separate city/region/country matches. Workplace and geography
remain the scorer's existing alternatives; do not imply a new geographic restriction.

## Resume feedback (NS-453)

Describe a failed resume check using only the fixed category and optional item number.
Keep skipped link counts and deferred Career DNA status visible together. A successful
file read alone is insufficient for a saved message.

## Check Applications overflow in real Chromium (NS-431)

Verify that Live, Queue and List stay within 320, 390 and 1280 pixel viewports, including the full segmented control. Use the actual view with compiled CSS in an offline browser.
Install Chromium with `pnpm --filter @northstar/gateways exec playwright-core install chromium` before running the browser tests.

## Review scanned résumé text locally before importing (NS-455)

Detect pages with no text and image pages with fewer than 40 non-space text characters. Read up to four such pages with bounded local tools and present an editable review before profile extraction. Preserve the original attachment. Reject missing, protected, oversized and unreadable input without updating the profile. A searchable copy is still required for independent attachment checks before sending.
Use optional Linux prlimit, Poppler pdftoppm and English Tesseract via pipes. Limit each process to 512 MiB, eight CPU seconds and ten elapsed seconds, with a 25-second scan budget. Keep only hashes and review tickets in memory for 30 minutes. Reviewed text follows the existing profile extraction route. No OCR service or new network access.

- "What the job site answered" (NS-562, ADR-0094, words in `src/site-answer.ts`) shows on a stopped
  application's page only when the API's `stop.siteAnswer` is there: the code's fixed words
  (`siteAnswerLines`; an unknown code reads `UNREADABLE_ANSWER`) and always `NOT_PROOF` after them.
  The words say what Northstar saw, never that nothing was sent, and never name the job site's
  software. `SITE_ANSWER_WORDS` is held to the domain's codes by `site-answer.test.ts`.

- NS-602: a handoff push (`handoff`, which now names its `application`) and a live check push
  (`live_check`, an application id and `captcha` or `email_code`) open `/pipeline/<uuid>`, built
  from the checked id only; their words are copies of `pushWords` held by the parity test. A
  person-check card that `prefill` allows, while `GET /handoffs`' `oneClickOn` is true (off when
  missing), leads with "Fill it and open the site" (`FillAndOpen`,
  `app/prefill-code.tsx`): it posts `{ handoffId }` to `POST /applications/fill-arm` only on Paul's
  click and opens the site in a new tab (`noopener,noreferrer`) only after a valid arm answer; a
  refusal opens nothing and says why (`armMessage`). The browser may block that tab, so
  `FILL_OPEN_READY` never claims one opened.
- NS-602 slice 2: a clear stop (`pressed` false, not `checkSubmission`) offers finishing on the site
  (`cardActions`' `bySite`: "Fill it and open the site" while `fill`, else "Open the site"); a
  questions card keeps "Answer it" and "Try again now" as its main steps (`cardSteps`). A card that
  may have gone out never offers either, keeps "It didn't go through, prepare it again" (Paul,
  2026-12-22), and in the lists shows what the job site answered (`siteAnswer`, `siteAnswerLines`:
  the code's words, then `NOT_PROOF`); the application page shows it in its own section instead.
  "Checks you passed yourself" (`check-time-section.tsx`, words in `src/check-time.ts`) reads
  `GET /pipeline/check-time` apart, in words only, "too few yet" below the minimum.
