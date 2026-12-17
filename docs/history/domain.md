# History: packages/domain

Moved word for word from AGENTS.md by NS-471. This is what each ticket built, in the
order it was written. The rules agents follow are in AGENTS.md; where this file and
AGENTS.md disagree, AGENTS.md and the code win.

- `packages/domain/` (NS-105): the application state machine (`nextStatus`), the `DomainEvent`
  Zod schema and branded ids. Pure code, no I/O.
  Since NS-171 also the weekly growth planner (`growth.ts`, GRW-001…004): `planWeek` puts at-risk
  tracks first, then priority, target date and id; the first `wipLimit` (default 3) are in focus
  with at least two blocks each, the rest get one maintenance block, and the week never exceeds
  `weeklyMinutes` (default 480, Q-09). Since NS-210 stored in `packages/db` (`growth-schema.ts`,
  `growth-write.ts`: tracks from Paul's file, touches, settings and one plan per week, all
  append-only) and run by `profile growth plan`. Since NS-232 each track in the file may also have
  indented lines under it: `goal: …`, `done when: …` (GRW-001, 1–300 characters each) and up to
  20 ordered `- <milestone> [| done YYYY-MM-DD]` (GRW-002), stored with the version
  (`growth_track.goal` / `done_when`, append-only `growth_milestone`) and printed by
  `profile growth tracks`; never in events or spans. No settings page or calendar blocks yet, and
  the planner doesn't use milestones.
  Since NS-172 also growth check-ins and the weekly review (`growth-progress.ts`, GRW-005…007):
  `parseCheckIn` (track, time, minutes, optional percent; no free text), `applyCheckIns` (moves
  each track's last touch forward, which feeds the next `planWeek`), `trackDashboard` (minutes
  against plan, days since touched, at risk, a week streak that never resets mid-week, percent per
  week still needed) and `weeklyReview` (moved, not reached, a neutral log; UX-032). Since NS-214
  stored (`packages/db`: append-only `growth_check_in`, one per client idempotency key, and
  `growth_review`, one per week; a check-in also moves the track's last touch for the planner)
  and in the app: the API's `GET /growth`, `POST /growth/check-ins` and `POST /growth/review`
  (session only, `apps/api/src/growth.ts`) and Grow under More (`/grow`). `weekStartOf`
  lives here now. No auto-detected progress or heatmap yet.
  Since NS-324 (slice 1) the tracks, the planner's settings and the week's plan are in the app
  too: the API's `GET`/`POST /growth/tracks`, `POST /growth/settings` and `POST /growth/plan`
  (session only, `apps/api/src/growth-tracks.ts`) use the commands' own checks. A saved list is
  refused if any text holds `|`, a line break or a control character (`unwritableTrack`), then
  written in the tracks file's format (`formatGrowthTracks`, `packages/profile`) and read back
  by `parseGrowthTracks`; only what it accepts is stored (`setGrowthTracks`), and a refusal names
  the track by its place only (`invalid_track:<n>`). A new track's key comes from its name
  (`newTrackKey`), unlike any key used before (`readGrowthKeysEverUsed`, `packages/db`), so it
  never inherits a removed track's time. Settings pass `parsePlanSettings`; a plan is `planWeek` and `saveWeekPlan`, once
  a week. The web app's "Your skills and projects" (`/grow/tracks`, `src/grow-tracks.ts`) and
  "Plan my week" on `/grow`.
  Since NS-164 also `mailStatusChange` (`mail-status.ts`, INB-004/011): a linked email's kind
  gives a target status (confirmation → `confirmed`; assessment, interview request, scheduling →
  `in_process`; offer; rejection), taken only as a `nextStatus` move. It applies by itself only on
  a `matchMail` link with `senderVerified`; otherwise it is a proposal for Paul's confirm queue.
  Since NS-321 (slice 1) its caller is the inbox run (`runStatusMoves`, `packages/funnel`,
  `status.ts`, right after sorting, in `funnel inbox` and the worker's 15-minute reads): sorted
  emails received in the last 14 days (since NS-428 also those sorted in them, if received within
  60, `LATE_SORT_EXTRA_DAYS`) that belong to an application, oldest first
  (`readMailStatusCandidates`, `packages/db`, `mail-status-write.ts`; a link Paul made is `other`
  and never verified), only those that can still move their application (`MAIL_MOVABLE_FROM`),
  at most 25 moves and proposals a run. It decides with `mailStatusDecision`: `mailStatusChange`,
  except that a move to `rejected` or `offer` happens by itself only when the rules sorted the
  email (the model's reading of an untrusted body is a proposal, `model_classified`). `apply` moves
  through `transitionApplication` by `system` (`moveByMail`, reason code `mail_verified`, the
  email's kind in the payload; feed "The application is closed (from the company's email)"); `propose` stores
  one `mail.status_proposed` event on the application ("An email may mean: …. Check it in the
  Inbox"). Each email is handled once by its keys (`mail:<id>:status`, `:status_proposed`,
  `:status_dismissed`; no table, no migration). Since slice 2 Paul decides them in the Inbox:
  `readOpenStatusProposals` (`packages/db`, read-only: proposals with no move or dismissal whose
  move still applies from the status now, with the status each was filed at, newest first, at most 50, with the job's title, company and
  the email's thread) and `decideMailStatusProposal` (Confirm moves it by `user` through
  `moveByMail`, reason code `mail_confirmed`, only from the status Paul saw on the page; Dismiss stores `mail.status_proposal_dismissed`; both
  under the application's row lock, so one email gets one decision; `NotFound`, `AlreadyDecided`,
  `NoLongerApplies`), served by the API's `GET /inbox/status-proposals` and
  `POST /inbox/status-proposals/decide` (session only, `apps/api/src/inbox.ts`), and the Inbox's
  "Did this email change anything?" group with "Yes, move it" and "No, leave it"
  (`proposalRows`, `src/inbox.ts`; `app/inbox/proposal-actions.tsx`).
  Since NS-335 (slice 1) the step has its own pause switch, `agent:mail-status` ("Moving
  applications from your email", `MAIL_STATUS_SWITCH`): off, `runStatusMoves` reads and writes
  nothing, asking again before each move or proposal so a pause holds mid-run; `funnel inbox`
  says it is paused, and the worker's reads record it on the `mail.status_moves` span. The Status
  page offers it from the start, beside
  `auto_apply` and `push`. `matchMail` also says which domain vouched for a linked sender
  (`verifiedBy`: `company`, `ats` or null; `senderVerified` is still either). Since slice 2
  (migration 0131) `recordMailLink` stores it (`mail_link.verified_by`, a CHECK keeps it to the two
  codes and to verified senders), `readMailStatusCandidates` gives it, and `mailStatusChange` moves
  a status by itself only for `company`: a pass only by a shared ATS domain is a proposal
  (`sender_is_job_site`, "It came through the job site's mail…"), and a link stored before 0131
  has none, so it is a proposal too. `MAIL_PROPOSAL_REASONS` (`packages/domain`) lists the reasons
  once for the db, API and funnel.
  Since NS-427 (#1013, slice 1, migration 0162) a confirmation can also settle a stop where the
  form may have gone out: for an application at `needs_human`, a confirmation the rules sorted,
  linked by `matchMail` and vouched for by the company's own domain (`mailClearsHandoff`,
  `MAIL_HANDOFF_FROM`, read by the same step; never the model's reading, a job site's domain or a
  link Paul made), goes to `clearHandoffByMail` (`packages/db`, `handoff-mail-write.ts`). That
  checks again from storage that the email is linked by the application's own tag or thread (never
  by sender alone, which can't tell two jobs at one company apart), that the application's newest
  submission pressed submit and stopped
  as `no_confirmation`, `driver_error` or `outcome_unknown` (`MAY_HAVE_GONE_REASONS`), that its
  form handoff is still open and its last press preceded the email. Migration 0179 also permits
  an authenticated ATS or company message with an independent deterministic receipt check
  (`matchesTaggedReceipt`), the exact application tag and a matching employer. This second
  path covers post-press CAPTCHA and MFA stops too. The inbox revisits indexed mail without
  an age limit for those open stops. Then it closes the handoff as
  `mail_confirmed` by `system` and moves `needs_human` → `submitted` (reason code
  `mail_confirmed_handoff`, `submittedVia` from the stopped run's decision, keyed
  `mail:<id>:status_submitted`) and then → `confirmed` (`mail_verified`, the email's own move key).
  `transitionApplication` refuses `needs_human` → `submitted` by `system` without that reason code
  and a `mail_confirmed` handoff the key's email links to (`NotMailConfirmed`), and a trigger holds
  `mail_confirmed` to a pressed may-have-gone form stop. Any weaker email does nothing there; the
  card keeps "I submitted it". The cleared application gets the confirmed push only, never also
  "Application sent".
  Since NS-316 (slices 3–4, ADR-0034) also `adapterKindOf` (`apply-package.ts`: `known` only for
  `DETERMINISTIC_ADAPTER_ATS`, its own list pinned against the gateway's adapters; the Gate's and
  the producer's `adapter` fact) and the general filler's package shape (`generic-package.ts`):
  `GenericApplicationPackage` (`ats: "generic"`, the first page in full with its map, the
  later-page values with `maxUses`), structured value keys (`contact`, `setting`, `answer`,
  `file`; never free text), `mapProblems` (the one map-to-page rule) and the `fieldListSha256` /
  `genericPackageSha256` hashes over `canonicalJson`.
  Since slice 5 the Gate files one: `requestGenericPackageApproval` (`packages/db`,
  `generic-package-approval.ts`) resolves every value again from storage (the checked contact, the
  stored setting for its field and qualifier, the newest banked answer with only `{company}`
  filled, the resume's own name), requires an apply URL on one of the job's own source hosts
  (since NS-401, for a job whose every ATS source is Ashby, exactly that posting's own application
  page, `ashbyPageOf`, since Ashby's host is every company's),
  Paul's contact and the newest tailored PDF, derives `adapter: generic`, `formSeenBefore: false`
  and every value `new` (see the NS-407 rule below), and stores it in its own append-only
  `generic_application_package` (the deterministic readers never see it, but for
  `readDecisionPackage` since slice 8c). Its caller is the job
  pipeline's producer (slice 8b, below).
  Since slice 6 the Apply Gateway takes one too (`packages/gateways`, `src/apply/generic.ts`):
  `submitApplication` sends a package whose `ats` is `generic` to `submitGeneric`, which checks
  the apply host (`genericHost`, `packages/domain`) and the form's action host, verifies the
  approval for `genericPackageSha256`, re-hashes the resume, asks `auto_apply`, `adapter:generic`
  and the per-host breaker `ats:generic:<hash>` (the first 16 hex of the host's SHA-256: a punycode host's `--` breaks the name rule, and the site's name stays out of the table), claims with `ats: "generic"` (the requisition is
  `generic:<jobId>:<host><path>`, read by the claim; migration 0127), then drives a
  `GenericFormDriver` (an optional port; unbound, it is `HeldBack` with nothing claimed). A form
  whose field list doesn't hash to the approved first page is `form_changed` before anything is
  typed. The resume is uploaded as `resumeFileName` (moved to `packages/domain`).
  After a press, `driveGeneric` checks challenges first. Two receipt checks can establish
  submission. Both require the form to be gone and receipt words visible only after the press.
  - Ashby (NS-401 slice 3, `isAshbyConfirmation`, `src/apply/ashby-confirmation.ts`) requires
    the approved application page's exact path on Ashby's host, its form and submit button gone
    (the survey's own box aside, `ashbyFormsLeft`), and "Your application was successfully
    submitted" shown now but absent before the click. The rule comes from the page Paul sent
    after applying by hand. An employer's question quoting the words never counts.
  - Other generic career sites (`isGenericConfirmation`, `src/apply/generic-confirmation.ts`)
    require a changed pathname on the approved host and a visible phrase matching `RECEIPT`.
    A query or fragment change alone never counts. Ashby is excluded from this check.

  With either confirmation, `keepProof` (`src/apply/proof.ts`) records the page's HTML, a
  screenshot and what was typed by locator. The run then moves the application to `submitted`. Its
  driver is bound since slice 7c, and the submission activity reaches it since slice 8c.
  Since its safety slice the readers can't miss a generic package. The Queue never approves an
  `application_package` request with no stored package of either kind (`missing_package`,
  `missingPackages`). Since NS-336 it shows a generic one: `readGenericPackageView` (`packages/db`,
  read-only) gives the site the details go to (the apply URL's host only, ADR-0034 item 5), whether
  approving also makes or signs in to an account there, each mapped first-page field's label and
  what fills it (a contact detail or the resume by name only, else the value) and the later-page
  values, never the contact values, files, full apply URL, locators or the account's email. A generic
  request is approved only on its own card, never in a batch (`approve_alone_site`), and the card
  names its site and any account step without a click (`GET /approvals`' `site`, through
  `genericPackageSites`; the host whole, never cut). A package whose site can't be shown can only be turned down.
  Since NS-322 the card words an account step in ADR-0039 item 1's words (`siteLines`: "Northstar
  will also make an account on this site, with an email address just for it", that it accepts
  the site's terms for job seekers and keeps the password it makes, or that it signs in to the
  account it made there), and such a package is approved like any other generic one, on its own
  card. The API's `GET /approvals/generic-package` (session only,
  labels through `postingText`) serves it, and the Queue's "Show the answers" falls back to it
  (`genericLines`, `apps/web/src/generic-package.ts`; no Edit). `readPackageResume` reads a generic
  package's resume too, so Paul approves one himself like any other (every value `new`). Posting
  closure also closes a generic request. The starter reads the newest stored package across both
  tables (since slice 8c it starts a generic round's run too), and "Prepare it again" does as well. The
  worker names `PolicyNotAllowed`. "Needs your hands" offered no Pre-fill on a generic handoff
  until NS-411 (ADR-0051), which fills its approved first-page answers by label.
  Since slice 7a the page reader exists (`src/apply/browser/generic-collect.ts`):
  - `collectGenericPage`, self-contained in the page like `collectPage`, lists each form's visible
    answerable controls. For each it gives the locator (name, else id, else `@<index>`), kind,
    label (`<label>`, `aria-label`, `aria-labelledby`, then `placeholder`), options and
    `maxlength`, plus the form's action and method.
  - `checkGenericCollected` checks the answer's shape in Node and turns the largest form into a
    `GenericFormPage`. A label with a hidden character or lookalike letters is `null`.
  - A name or id is a locator only when it finds exactly that control; otherwise the control is
    found by its place.
  - It refuses the form on an option it can't show as it is (too long, alike another, lookalike
    letters), a hidden or unnamed radio, a multi-select, or a method or action it can't trust. It
    also refuses an answer over its size budget.
  - The 7b driver judges the same form with `collectPage`'s facts and never picks its own.

  Since slice 7b the browser driver exists (`src/apply/browser/generic-browser.ts`,
  `createGenericDriver`), bound to the apply host alone.
  - **Before loading:** the host must pass `genericHost`, not be prohibited, and resolve to public
    addresses only. These checks are required ports.
  - **Requests:** the guard sits on the whole browser context (a required port), WebSockets
    included. It aborts any request to `localhost`, to a non-public IP literal, or to a name that
    resolves to one, and any main-frame navigation off the apply host.
  - **Guard gaps:** it never sees a server's redirect hops, and DNS rebinding beats it. The
    checking proxy closes both (ADR-0042, below).
  - **Filling:** it fills by name or id, and a choice by its approved place. Right before the click
    it reads the form again and reads every value back.
  - **Refused forms:** a form with a combobox, or one needing a place locator, reads as another
    page.
  - Since slice 7c the worker binds it (below).

  Since its proxy slice (ADR-0042, Proposed, amending ADR-0034 item 7) the checking proxy exists
  (`src/apply/browser/checking-proxy.ts`, `startCheckingProxy`, Node built-ins only). It listens
  on `127.0.0.1` on a port the OS picks, one per browser session.
  - It takes only `CONNECT host:443`. It resolves the host once through c-ares (never
    `dns.lookup`, which shares libuv's threadpool), requires every answer public (an
    `isPublicAddress` port), refuses `localhost`, `*.localhost` and private IP literals, and
    dials the checked addresses in order, never the name again. It never terminates TLS.
  - Anything else gets a 403: plain `http:` or `ws:` proxy requests, another port, a malformed
    target.
  - A connect that fails, or a port that throws, gets a 502; neither can crash the worker.
  - Limits: 64 open tunnels, 500 names, 10 s to resolve and to connect, 60 s idle.
  - Its `apply.proxy` span holds counts and refusal codes only.
  - Its tests use local sockets and a fake lookup.

  Since slice 7c the worker binds the general filler. `launchGenericBrowser`
  (`src/apply/browser/launch.ts`) does it in this order:
  - It starts the session's proxy first; no proxy, no browser.
  - It launches Chromium through it with `<-loopback>` named in the bypass list itself
    (`GENERIC_PROXY_BYPASS`, not left to Playwright's default, which an environment variable can
    turn off) and WebRTC held to proxied connections (`GENERIC_BROWSER_ARGS`:
    `--webrtc-ip-handling-policy=disable_non_proxied_udp`). Downloads are off and service workers
    blocked.
  - Before any site is opened, `webRtcHeld` makes the page gather ICE candidates against a STUN
    server on a local UDP port. One packet closes the session with `UnsafeBrowser`. Full Chromium
    honours the switch; Playwright's headless shell doesn't, so it is never used for this.
  - Its options take only a test's proxy `lookup` and `connect` (`proxyPorts`), never another
    proxy.
  - Closing it closes the browser (waiting at most 10 s), then the proxy, and a failed start
    leaves neither running. Since NS-343 a browser that won't close in time is recorded on an
    `apply.browser_close` span (outcome `left_running`, the error's class only, marked an error)
    and the proxy closes anyway, so it has no network; a failed start's close has the same limit.
    It is never killed (NS-346, #678, decided as options 1 + 4): `launch()` gives no process
    handle, and a browser server's endpoint is disclosed at its own `GET /json`, so any local
    process could drive it. It stays until the worker restarts, cut off from the network, and the
    session's optional `onLeftRunning` hook (the error's class only, called after the proxy closed; a hook
    that throws or hangs is given up, its class on the span as `report_error`) lets the worker file one
    `apply.browser_close` dead letter (`left_running`) a candidate per worker process
    (`leftRunningLetter`, `wiring.ts`, keyed by the process's run), which says to restart.

  `launchGenericDriver` puts `createGenericDriver` on that session; its `AddressChecks.isPublicAddress`
  is also the proxy's rule. `deferredGenericDriver` (`browser/deferred.ts`) starts both only on
  the first open, like `deferredFormDriver`.
  - The worker's `browserPorts` (`apps/worker/src/wiring.ts`) binds `openGenericDriver` whenever
    `WORKER_CHROMIUM_PATH` is set.
  - Its address checks are `genericAddressChecks`: `packages/sources`' `isPublicAddress`,
    `safeFetch`'s rule for a name (every answer public, within `DNS_TIMEOUT_MS`, looked up
    through c-ares, never `dns.lookup`) and `termsFor`.
  - `WORKER_CHROMIUM_PATH` must name full Chromium: a headless shell fails the WebRTC check.
  - `apps/worker/src/generic-browser-e2e.test.ts` runs a real Chromium (as the beta test finds
    it) behind a proxy that resolves and dials nothing, counting at the socket. It shows that
    none of these reach a local listener, each refused at the proxy for its own reason:
    - a direct request to loopback, `[::1]` or `169.254.169.254`;
    - a site's 302 or 307 hop to loopback;
    - a page's WebRTC.

    Where a headless shell is installed, it also shows the launch is refused.
    Since NS-342 it also shows a page's WebTransport (`https://127.0.0.1:<port>`, and `[::1]`
    where present) sends no UDP datagram to a local listener. That case turns off Chromium's own
    `LocalNetworkAccessChecks` (a test-only launcher adds it to Playwright's own disabled
    features, read from `chrome://version`, since Chromium keeps only the last such switch) so
    only the proxy stands in the way. A positive control with the same args and no proxy sees
    datagrams arrive.

  Since slices 8b and 8c the job pipeline files generic packages and, once Paul approves one in
  To approve, sends it here; a package with an account step is driven only
  while its account steps are bound (`submitGeneric` refuses it otherwise, `AccountStepNotBuilt`).

  Since slice 8a the package's map exists as plain code in `packages/pipeline` (`generic.ts`, no
  model or I/O; no caller yet, 8b wires it).
  - `codePicks` reads each label by code alone:
    - a contact field only by its whole label ("Email address", never "Referrer's email");
    - the resume only into a file field labelled as the resume or CV;
    - a factual question that `answerFactual` answers from Paul's settings;
    - a narrative question `matchQuestion` matches, with a banked answer.
  - `checkFieldMap` (ADR-0034 item 4) checks any picks, code's or later the `form-map` route's,
    and resolves each value from the stored context only:
    - a negated or disguised label takes nothing;
    - a pick stands only where code's own reading of the label is that key, and a setting or
      banked answer only where every word of the label is the canonical question's own wording,
      a filler word, the company's or the setting's whole name (`isKnownWording`, NS-277), so
      "Will your spouse require visa sponsorship?" gets nothing;
    - a choice takes the one option equal to the value (NFKC, spacing and case aside, and as the
      Gate compares them; never containment; a disguised or negated option other than "No"
      never); since NS-399 (ADR-0047, amending ADR-0034 item 4) a factual Yes or No that equals no
      option takes the one option `yesNoOption` picks, and the Gate's `resolves` accepts only that
      pick at that index (a later-page value stays equal-only);
    - a setting whose rendered answer the Gate wouldn't accept ("onsite" as "On-site") is left
      out;
    - a value over `maxLength` stops, never cut.
  - `buildGenericPackage` builds the first page's package with no later-page values. Each required
    field with no value counts under a `package.needs_human` code (`GENERIC_NEEDS_CODES`):
    `file_upload`, `cover_letter` (a file or a text box), `no_phone` or `unmapped_required`. An
    optional one stays blank. A test files a built package through `requestGenericPackageApproval`: every value `new`.

  Since NS-162 item 3 the `form-map` route exists (`packages/pipeline`, `form-map.ts`, prompt v1),
  off by default with no caller (ADR-0034 item 3):
  - Its input is the page's labelled fields (at most `MAX_MAPPED_FIELDS`, 100; kind, required,
    label, up to 10 options), one JSON line each in one `untrustedBlock`, never a locator. It also
    gets `formMenu`: each contact detail with a value, each stored factual setting, each banked
    answer and the resume, by plain description only ("Your email address"), never a value.
  - It answers per field number one menu index or null (integers only, `FormMapOutput`).
    `picksFromOutput` drops an index or field out of range, and every pick for a field named
    twice. A refusal, cut-off or invalid answer gives no picks, and `HeldBack` throws.
  - `modelPicks` runs it only with `enabled: true`. `mapPicks` keeps code's pick wherever it has
    one, and `checkFieldMap` still decides each pick. Today that check stands only where code's
    own reading agrees, so the route adds no value code wouldn't.
  - Its eval set is `evals/form-map/`: 7 synthetic Workday-like, iCIMS-like and custom cases,
    graded by the expected index per field and by `checkFieldMap` against `FORM_MAP_CONTEXT`. The
    fixtures are hand-written, one deliberately wrong, so the baseline is a provisional 6/7.

  Since slice 8b the job pipeline uses 8a's map for a job none of whose sources has an ATS
  (`genericApplyUrl`, `packages/pipeline`: the first source URL `genericHost` accepts).
  - **The read.** `readGenericPage` (`packages/gateways`, `src/apply/generic-read.ts`) opens that
    page once and closes it, typing and pressing nothing. It sits behind the same `auto_apply` and
    `adapter:generic` switches and the apply host's breaker as a submission (only a timeout counts
    against it). It answers a form, a challenge, no form (another host, or a form posting
    elsewhere, or a page its guard stopped from leaving the apply host), a URL it may not open (the
    driver's own refusal included), sending off (no browser,
    or one that can't hold WebRTC to the proxy) or held back. Its `apply.generic_read` span holds
    the outcome only.
  - **The producer.** `prepareGenericPackage` (`packages/pipeline`, `prepare-generic.ts`) opens
    nothing until Paul's contact and the tailored PDF are stored, then maps the read page with 8a
    and files through `requestGenericPackageApproval` in the deterministic producer's own round
    (`fileRound`, now shared: the same package ids, moves and crash resume). Anything else is
    `package.needs_human` with `no_apply_page`, `browser_off`, `page_challenge`, `not_a_form` or
    8a's codes, recorded again when the page's fields change. A map that takes neither the resume
    nor Paul's first name, last name and email is no application (`isApplicationShaped`,
    `packages/domain`: a newsletter or search box) and is `not_a_form`; the package schema refuses
    it too, so the Gate never files one.
  - **The worker.** `preparePackage` answers `generic` for such a job. The `preparePackage`
    activity hands it to `prepareGenericPackage` on the `apply-browser` pool (the visit opens an
    untrusted page) only while a browser can run (`genericReady`: sending on and
    `WORKER_CHROMIUM_PATH` set); otherwise it records `browser_off` itself, so no task waits on a
    stopped pool. The workflow's step is behind `patched("ns-316-generic-producer")`. Only ids and
    codes cross Temporal.
  - **Waiting for Paul.** A generic round that needs Paul's decision waits in To approve.
    `readPipelineState` gives `packageKind`.

  Since slice 8c a generic round runs like any other once Paul approves it:
  - The job pipeline starts its submission run (behind `patched("ns-316-generic-submit")`; a run
    from before it leaves the start to the starter), and a rerun at `awaiting_approval` starts it
    instead of filing again. `generic_filed` now carries the round's hash.
  - The starter's open rounds (`readPipelineWork`) and its missed-round letters
    (`readMissedRounds`) count generic rounds, and the decision relay (`readPackageSignals`)
    signals them.
  - The submission activity loads a generic package through `readDecisionPackage`, checked by
    `genericPackageSha256` and its application, and the Apply Gateway sends it to `submitGeneric`.
  - Every value is `new`, so a saved rule cannot approve a generic package. The only policy
    exception is the built-in "Your profile only" rule (NS-407, ADR-0050), subject to all
    checks below. An account step or Oracle part always requires Paul's approval.

  For public preparation, follow at most two unambiguous, same-posting Apply destinations.
  A same-job, titled application iframe and a standalone fieldless GET button can name
  a destination. Read the URL without activating a button or running a form handler.
  Only repeat a public read. Never retry a press, registration, verification or upload on
  a timeout. Typed Lever and Workable postings use `hostedApplyUrlOf`. Pin the employer
  and job through the Gate, browser POST and extension handoff. No host-wide account on
  shared sites. These forms support one POST and require new visible receipt evidence on
  that posting. A CAPTCHA here keeps an actionable stop, including on crash recovery.
  Country selects allow at most 300 choices with a recognized label. Other lists keep the
  100-choice limit. The Gate independently rechecks the unique match and original index.

  Since NS-162 (#113, item 2 slice 1, ADR-0034 item 6) a run goes on to later pages:
  - **The driver.** After a press the generic driver reads the page again. A form on the apply
    host comes back as a form and is opened for the next press, under `open`'s reads and NS-256's
    checks.
  - **The mapper.** The Apply Gateway's optional `mapLaterPage` port is bound by the worker to
    `mapStoredLaterPage` (`packages/pipeline`, `later-page.ts`). That is code's own label reading
    (`codePicks`, `checkFieldMap`) over the stored context with the package's own contact and
    resume. It keeps only keys on the approved `laterPageValues`, each exactly its approved value
    (a choice only an equal option, never a Yes/No first-word pick), once a page and within
    `maxUses` (counted by `valueKeyId`, `packages/domain`).
  - **The loop.** `driveGeneric` presses a later page only when it isn't a page already pressed
    (its field-list hash) or page 1 back with any of its controls, every required field mapped and
    at least one field takes a listed value. It checks the mapper's answer again
    (`laterMapProblem`: listed keys, exact values, once a page, `maxUses`, `mapProblems`); a
    breach presses nothing (`driver_error`). Each press is recorded first. The run stops at
    `MAX_GENERIC_PAGES`, within one `GENERIC_RUN_BUDGET_MS` (8 minutes from the claim, account
    steps included, below the activity and the claim lease). A slow mapper or a step the budget cut
    short never counts against the host's breaker. Ashby's page is one page: nothing after its
    press is read as a later form.
  - **Endings.** A required field the list can't fill is `unmapped_required` with its name.
    Without a recognized receipt or a safe next page, hand off as `no_confirmation`.
    Keep challenge and driver failures distinct. Never retry a press on uncertain evidence.
  - **The list.** Since slice 2 the producer lists Paul's plain settings page 1 didn't use
    (`laterPageValuesFor`, `later-page.ts`: `LATER_PAGE_PLAIN_FIELDS` in `packages/domain`, such as
    location, relocation, notice period, start date and profile links; `maxUses` 1; each value as
    code's own reading renders it). Never a contact or file key. The Gate refuses any key that needs
    Paul's tick (`laterValueNeedsTick`: an APPLY-012, keyed or eligibility setting, or a banked
    answer) unless Paul ticked it. A run's uses count page 1's map too. Since slice 3a Paul's tick
    is an edit of the waiting request (`tickGenericLaterValues`, `packages/db`): the ticked values
    are added once each, the Gate derives the package again with `{ ticked: true }` (only this path
    sets it) and files it through `editRequest`, still waiting for his OK. `tickableLaterValues`
    (`packages/pipeline`) offers his stored settings that need a tick, each with its question. The
    API's `GET /approvals/generic-package/tickable` and `POST /approvals/tick-later` serve it; the
    server matches each ticked id against what may be ticked now (`pickTicked`); the list is empty
    once the request no longer waits (`readGenericTickContext`'s `pending`). Since slice 3b To
    approve's "Show the answers" on a general filler package offers them as checkboxes
    (`app/approvals/later-ticks.tsx`, words in `src/generic-package.ts`), and "Add the ticked
    answers" files the edit, which waits for his OK again. Since slice 3c his banked answers can be
    ticked too (`tickableLaterAnswers`, `packages/pipeline`): the newest approved version per
    narrative question, shown in full with its question, filled as a later page's mapper fills a
    field with no length limit (`adaptAnswer`: the long version, `{company}` only with a plain short
    name), and the Gate takes it only when it is exactly that text (a later field too short for it
    takes nothing). Since its follow-up a tick names each value by its id and the SHA-256 of the
    text the page showed (`textSha256`, `apps/api/src/approval-ports.ts`), so a value whose text
    changed in between (a newer banked version, a changed setting) refuses the tick by its place.
    `apply.submit` carries `northstar.apply.pages`.
