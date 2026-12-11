---
paths:
  - "apps/web/**"
  - "packages/ui/**"
---

# Web app and UI kit (ADR-0045: obsidian dark, amending ADR-0009 and ADR-0038)

The current visual direction is [DESIGN.md](../../DESIGN.md): since NS-366 (issue #746) Paul's
obsidian dark look, one theme, Inter from `app/fonts/` through `next/font/local` (never
downloaded), Tailwind CSS on the tokens (`app/tailwind.css`: its theme holds only Northstar's
tokens, no reset; never add an ad hoc color, size or font to it) and Lucide icons
(`lucide-react`, decoration only beside their words). It supersedes the Apple-inspired and
Momentum styling described below. The floating dock has three tabs, Activity, Applications and
Account, with More for the rest. Build new screens from `src/ui.tsx` (`StatusPill`, `Monogram`,
`ListRow`, `RowList`, `SectionHeader`, `PillLink`) and `src/segmented.tsx` (`Segmented`).
Semantic tokens stay in `globals.css`; responsive workspace and material rules are in
`app/workspace.css`. Applications keeps secondary filters and alternate views in View options.

`apps/web` exists since NS-156 (a Next.js shell; Today, `/health` since NS-153, the Queue,
`/approvals`, since NS-139, Applications ("the Pipeline" before NS-328, "My applications" until the first-run pass, matching the dock tab), `/pipeline`, since NS-168, and Settings → Accounts,
`/settings/accounts`, since NS-198, Settings → Search, `/settings/search`, since NS-199, and "Your
contact details", `/settings/contact`, "What jobs you want", `/settings/jobs`, "Companies to
watch", `/settings/companies`, and "Answers for application forms", `/settings/answers`, since
NS-298, all listed on `/settings` in two groups, "Your details" and "How Northstar works"
(`SETTINGS_GROUPS`, `src/settings-index.ts`, NS-303: a test fails on a Settings page it doesn't
list). Since NS-303 Accounts reads "Job site accounts" and Search "Fresh-job alerts", in everyday
words; since NS-328 slice 4h its time zone is picked from a fixed list of places (`ZONE_PLACES`,
`src/search-settings.ts`) and shown as a place (`zoneWords`), never a zone code to type. Since NS-319 "What Northstar does for you", `/settings/features`, `src/feature-settings.ts`:
a big switch or picker per feature the server lists, each saying what it does, what it costs and
what it never does; its key list is a copy of `LIVE_FEATURES`, and an unknown key is left off; since NS-351 slice 2 it opens with "How much Northstar does for you", three autonomy presets (`PresetPicker`, `PRESETS` a copy of `AUTONOMY_PRESETS` held by the parity test) chosen only through `POST /settings/features/preset`, and an unknown preset name reads as Custom). A setup page saves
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
- Fonts are never downloaded at build time: the build runs offline in CI.

- Every signed-in page renders through `AppShell` (`src/app-shell.tsx`, NS-292): since NS-340 a
  `header.top-bar` with the brand, the nav and its health dot, and the account menu (`AccountMenu`:
  Add a passkey, Sign out), then `main.page` (`wide` for a dashboard page). Never render `PillNav` or a page's own `<main>` directly.
- Use the tokens and components in `docs/design/tokens.md`. No ad hoc colors, fonts or radii:
  every color is a `var(--…)` from `globals.css`, whose token blocks are the only place a hex
  color appears, and new spacing, type and motion use its `--space-*`, `--text-*` and motion
  tokens. No inline `style={…}`: add a class.
  `src/shell.test.tsx` checks all of this, the AA text colors and the `:focus-visible` ring.
- Navigation (NS-292 slice 2, UX-013; NS-366 for the set): the dock's three tabs (Activity,
  Applications, Account) stay fixed, and "Pipeline" is never a word on screen (the route stays
  `/pipeline`); the page's one `.primary` is the near-white `--action` (ADR-0045, keeping
  ADR-0038's 7:1 and never amber or coral); every other page goes in `MORE`
  (`src/pill-nav.tsx`) and passes its own path as `current`, so `sectionOf` marks exactly one tab
  or "More" entry. A new page needs a nav entry or a section that owns its path:
  `src/nav.test.tsx` fails otherwise. On a phone the health dot is hidden; Status is in "More".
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
- Simple for everyone (NS-328, #574: "so simple a 13-year-old and an 80-year-old can use it").
  The same test holds every visible sentence, and the domain lines shown as sent, to
  `src/readability.ts`. A sentence of 4 or more words fails when it is over 20 words, or has a word
  of 4 or more syllables that isn't on `EVERYDAY` or `NAMES` (the app, Google's products and the
  job sites; any other capitalized word is checked, so Title Case hides nothing). A sentence of 8 or more words also fails above Flesch-Kincaid grade 8. Rewrite a
  failing sentence; never add to `EVERYDAY` to pass one unless the word is truly everyday.
  `globals.css` uses no monospace (code, kbd, pre and samp take the body's font), and no page
  writes a raw ISO date or `toISOString()` into its text.
  Since NS-366 the type scale is Paul's own, 12 · 13 · 15 · 22 · 26 · 32 (`--text-md`, the body, is
  15px; he asked on 2026-12-09 that nothing look "jumbo", replacing NS-328 slice 3's 18px floor), and
  `--tap` (44px) is the least height of every button, field, folded section, show-more summary,
  menu item and nav tab, held by `src/shell.test.tsx` (which also fails on a later rule that shrinks
  one or sets it back to `block`); size text only with the tokens, never a px or em font size.
  A link that stands alone as an action is made a full tap tall in slice 4.
  Since slice 2 a list of things that happened (the feed, a timeline) goes through `feedDays` and
  `whenWords` (`src/feed-cards.ts`): cards by day, repeats folded, times in words; never a column
  of clock times. Only the same kind by the same actor folds, and a kind folds lines that differ
  only when it has a sum in `SUMMARIES` that is true of every such line (count jobs by name, not
  events); never give approvals, reveals or failures a sum. Day headings and time words are worked
  out in the browser only (`now` starts null), so they never differ from the server's render.
  Since NS-318 slice 2a Today's feed also gathers a day's lines about one job into one card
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
  the fixed `data-at` steps in CSS, never an inline style; every animation sits in NS-340's one
  `prefers-reduced-motion: no-preference` block, so reduced motion shows the same words, still.
  It is also the bar in Today's `.work-rows`. An application's page asks for itself again every
  5 s only while working (`RefreshWhileWorking`: `refreshTick` skips while the tab is hidden or a
  refresh is still out, and stops after half an hour).
  Since NS-337 slice 2 a working step's bar also says how much longer it usually takes
  (`timeLeftWords`, from the API's `estimate`), worked out in the browser only (`TimeLeft`,
  `now` starts null): never a negative number or a new guess past the usual time, only "Taking
  longer than usual", and nothing for a step that began over 6 hours ago.
- An application's page shows "What was sent" (NS-327 slice 2, `app/pipeline/[id]/what-was-sent.tsx`,
  words in `src/sent.ts`) from the API's `GET /applications/sent`, read apart so it fails alone:
  when and on which site (`sentLine`), whose OK (`approvedLine`), the job site's last page and the
  answers as text only (never HTML), a warning only when another resume went out, and the resume
  behind "Show the resume" (the Queue's `ResumePreview`). A `404` reads "Northstar has no copy"
  only for a status reached once it went out (`noCopyLine`), never who sent it; before that, nothing.
- "What the browser saw" (NS-358, `app/pipeline/[id]/browser-saw.tsx`, words in
  `src/browser-saw.ts`) shows on an application waiting for Paul's hands, read only when he asks
  from `GET /applications/diagnostic`: the steps in words (`stepLines`; an unknown code is left
  out) and the last page's picture from a `blob:` URL of type `image/png` made and revoked in that
  component, only when `pngBytes` finds a PNG; never a `data:` URL, storage or the page URL. The
  "Finish it yourself" card links to it (`browserSawHref`). Its first line (`leadLine`) says a
  stop may have gone out unless the API's `pressed` is false (no press row, NS-389), the card's
  own rule; a missing `pressed` reads as pressed.
- Settings → "Send applications for me" (NS-326, `/settings/send-for-me`, `src/send-for-me.ts`)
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
- Settings → "Gmail and Calendar" (NS-320 slice 2, `/settings/google`, `src/google-connect.ts`)
  connects and disconnects only through the API's `/settings/google/*` session routes. Connect
  sends the browser only to an `https://accounts.google.com/` link the API gave. The result Google
  returns with is a fixed code worded by `resultLine`; an unknown one shows nothing.
  Since NS-415 slice 2 a second card, "Drafts and prep time", connects and disconnects the write
  grant only through `/settings/google/writes/*`, words Google's return from the `writes` query
  key (`writeResultLine`), and always says Northstar never sends an email.
  Since slice 3 Status always offers its `google_writes`, `gmail_drafts` and `calendar_writes` switches (`FIXED`) and lists the two loops
  (`gmail_drafts`, `prep_writes`) with `writesOff` words while they can't run.
  Since slice 4 Today's checklist puts "Reconnect Gmail and Calendar" first only when
  `GET /setup`'s `googleWorking` is false (a connected sign-in broke); never before Paul connects.
  Since NS-360 Status lists the sign-in as "Gmail and Calendar" (kind `connection`): broken reads
  "Needs reconnecting" with a link to `/settings/google`, and Today's main button goes there
  ("Reconnect Gmail and Calendar") when that is the first thing left to set up.
  Since NS-360 slice 2 a part of kind `setup` (the sending browser) reads "Needs setting up" with
  `NO_BROWSER_MEANING` (down, linking to "What Northstar does for you") or `HEADLESS_MEANING`
  (degraded), both pointing to the guide through `inGuide`, and Today's main button is "Set up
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
- One obsidian theme (ADR-0045): the light and night token blocks hold the same values. WCAG 2.2 AA
  contrast.
- Every swipe and drag has a visible button and a keyboard key (UX-043). Cards under review lock
  can't be swipe-approved (UX-041).
- Celebrations follow the ladder in tokens.md only. Respect `prefers-reduced-motion`.
- The finished look (NS-340, #661): use the classes and pieces in tokens.md's "The finished look"
  (`.badge`, `.skeleton*`, `.toast`/`Toast`, `Icon`, `.icon-chip`, `.lift`, `.enter`,
  `.link-arrow`, `.live-dot`, and since NS-366 `src/ui.tsx`'s `StatusPill`, `Monogram`, `ListRow`,
  `RowList`, `SectionHeader`, `PillLink` and `src/segmented.tsx`'s `Segmented`) before writing a new one. Every transition and animation
  goes in the one `prefers-reduced-motion: no-preference` block; an icon is decoration only (its
  words say the same), and a counting number keeps the real one in the server's page.
- Rejections render as neutral "Closed" (`--closed`), never red. No guilt or loss copy (UX-045).
- One status vocabulary everywhere, from the application state machine (UX-020).
- Every score, skip and grade has a "why" (UX-014).
- No secrets in client code. The browser talks only to the API.
- A handoff for required fields (NS-361) lists the form's questions as plain text from the API's
  `missing` (the employer's words, already cleaned by `postingText`) and links to "Answers for
  application forms"; never a field name or a value.
- "My account is ready" (NS-322 slice 3d-2d) shows only on an account step's card (the API's
  `stage: "account"`: nothing was sent), goes only through `POST /handoffs/account-done`, and words
  each refusal with `accountDoneMessage`. The password is shown only through Settings → Job site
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
  `TIMED_OUT_MESSAGE` ("may have gone through"), never "nothing was done". A call that waits on
  the model passes its own longer limit (adding a resume, NS-299: `RESUME_TIMEOUT_MS`, 4 minutes,
  with `next.config.ts`'s `proxyTimeout` to match).
- Settings → Your resume (NS-299, `/settings/resume`, `src/resume.ts`) checks the file's type and
  size in the browser (`fileProblem`), sends it once to `POST /profile/resume` and words the
  answer with `resumeResultWords`: counts only, never the resume's text or the file's name; since
  NS-306 an added resume whose Career DNA couldn't be rebuilt adds `CAREER_DNA_LATER`. The
  file is held in the page's memory only while it is sent.
- Settings → "Your cover letter" (NS-390 slice 2a, `/settings/cover-letter`,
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
- Settings → Accounts (NS-198) never shows an account email: rows are built field by field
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
  Since NS-318 it also shows the resume it sends, before its answers, only when Paul asks ("Show
  the resume", `app/approvals/resume-preview.tsx`, the API's `GET /approvals/resume`): the PDF in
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
  does and "Show the resume", then one `.primary` naming the job, which approves only through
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
  `missingAnswerRows` (`src/answers.ts`): each in the Settings page's own question words, linked to
  `/settings/answers#answer-<field>-question`; an unknown key or reason is left out.
- The run inspector (NS-154) fetches a feed line's run (`GET /feed/run`) only when Paul asks, and
  shows it as plain text through `src/run.ts` (`callLine`, `totalsLine`).
- Pipeline filters (NS-207) live in the URL (`parseFilters`, `filterQuery` in `src/pipeline.ts`)
  and are applied by the API, never only in the browser. Today's counts (`src/today.ts`) come from
  the same lists their pages show; one that can't be read says so, never 0, and a feature that
  isn't built has no row (NS-296). Today opens with whether Northstar is running and, until
  everything is set up, "Get started" (`todaySetup`, `src/setup.ts`, from `GET /setup`: yes-or-no
  facts only; since NS-377 also whatever still stops an application from going out, so it never
  reads as done while nothing can be sent). Notifications are one button whose words follow this browser's state
  (`pushControl`, `pushedHere` in `src/push.ts`). Until notifications' keys are set (`GET /push/key`'s `publicKey`
  is null) there is no button, so the checklist offers no notifications step until they are. Since the first-run pass the checklist never shows a command:
  it asks only for what the app can't know (`setupChecklist`), and Gmail and Calendar and
  notifications (once their keys exist) are optional steps apart (`optionalSteps`), never the main button. Since NS-366 Activity follows Paul's order (Up
  next first since NS-328 slice 4l, so the next step is never below the fold): Up next with the
  page's one `.primary` (To approve's count named as its items, "Review 5 items in To approve"),
  "New jobs found for you" (`newestMatches`: scored, not weak, newest first, at most 5) with "See
  all your jobs", then "Your applications": Sent · In queue · Needs you (`SEGMENTS`,
  `segmentCounts`, `rowPill` in `src/activity-feed.ts`; a count it couldn't read is left out,
  never 0), setup, "Finish it yourself" ("Needs your hands" before slice 4l; `handsIntro`, worded by
  the cards' kinds since NS-431: a person-check only for one, "may have gone out" whenever a card
  may have), how
  Northstar is running, What happened, "This week" (`ThisWeek`, worked out in the browser only) and
  Notifications. An unreadable handoff list gets its own card.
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
- The Grow tab (NS-214, `/grow`, `src/grow.ts`) shows each track's figures through `trackCard`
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
- "Needs your attention" (NS-215 as Stuck work, renamed in NS-292; on `/health`, `src/dead-letters.ts`) shows a dead letter's kind and reason
  in words (`letterLine`), never its subject, and after Try again, Stop trying or I'll do it myself (NS-328) says what happens
  next for that kind (`nextStep`). A new producer's kind gets its words there.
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
- The Career DNA page (NS-130 slice 8, `/career-dna`, `src/career-dna.ts`) is read-only: each
  dimension's band in words with its evidence count (`dimensionRow`) and what changed
  (`changeSummary`). The report holds scores and counts only: never fetch or show atom or story
  text or ids on it.
  Since slice 9 its "Directions" and "Proof to build" sections (`src/career-directions.ts`:
  `directionRow`, `gapLine`) come from `GET /career-dna/directions`, read apart from the report so
  either can fail alone. Role and requirement text comes from job postings: shown as text only,
  already cleaned by the API's `postingText`.
  Since slice 14 each "What to build next" row has "Make it a growth track" (never `.primary`),
  which stores only on Paul's click through `POST /growth/tracks/add` and words the answer with
  `addTrackWords`; the API checks the name with the tracks file's own parser.
  Since slice 15 "Strengths your resume doesn't show yet" (`src/career-overlooked.ts`,
  `overlookedRow`) comes from `GET /career-dna/overlooked`, read apart so it fails alone: each
  strength's name and how many LinkedIn and website lines back it, never the lines or their ids.
  Since slice 13 a radar chart (`app/career-dna/dna-chart.tsx`, geometry in
  `src/career-dna-chart.ts`) draws the bands, never points, with the last report as a dashed
  outline; plain SVG in tokens only, each point a link to its `stack-table` row (`rowId`), which is
  the text version. No share, download or "Coming soon" on the page (Paul, 2026-12-02).
- Jobs (NS-130 slice 10, `/jobs`, `src/jobs.ts`) is read-only: each job through `jobRow`, its
  posting link only through `safeHref` (new tab, `noopener noreferrer`), and its fit reason in
  words through `reasonWords` (UX-014; an unknown code is left out, never shown raw). The order and
  the role filter are the API's (`GET /jobs`), never the browser's. Titles, companies and places
  come from postings: text only. Since slice 11 each job's why shows under its score through
  `whyLines` (codes in words, an unknown one left out): the checks, must-haves backed of total and
  the unmatched must-haves the API sends. Never show which atom backs a requirement or Paul's
  dealbreaker words on the page; `jobs why <id>` keeps those.
  Since NS-323 Jobs (and Today while its feed is empty) also has "Add a job you found"
  (`app/jobs/add-job-form.tsx`, `src/add-job.ts`): it saves only through `POST /jobs/add`, words
  each answer with `addedView`, and its button is the page's main one only when no other is.
  Never fetch the pasted link from the browser or show the server's ingest reason.
  Since NS-338 Jobs lists every job Paul added first, under "Added by you" (`addedRow`), whatever
  its state, each row anchored by `jobAnchor` (the id's safe characters only), and the add form's
  answer links to that row ("See it in Jobs", `jobHref`); a job he added never vanishes from Jobs.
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
  Since slice 2 an application not yet sent (`inQueue`, `src/queue-actions.ts`) shows "Star it"
  and "Remove from queue" (`QueueActions`, `app/queue-actions.tsx`) on its own page and its job's
  page. They go only through `POST /applications/keep` and `POST /applications/remove`, and are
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
  Since NS-431 every page counts by that one bucket: Activity, the chips, the Live view's amber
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
- Interviews (NS-240 slice 5, `/interviews`, `src/interviews.ts`, in the nav's "More") shows each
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
  Settings → "Company web addresses" (`refreshLink`, NS-369). That page (`/settings/domains`) has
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
  or a generic line, never text from a push, and a tap opens Today on this origin, never a URL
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
