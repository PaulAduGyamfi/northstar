---
paths:
  - "packages/gateways/**"
  - "packages/ats-adapters/**"
  - "packages/sources/**"
---

# Action gateways, ATS adapters and job sources (ADR-0002, ADR-0003, ADR-0007)

`packages/sources` exists since NS-114 (link ingest: `fetch.ts`, `ats/`, `jsonld.ts`,
`terms.ts`). The Apply Gateway is `packages/gateways` (NS-120); its ATS adapters live in
`src/apply/adapters/`, not a separate `packages/ats-adapters`. The Mail Gateway's draft writer
(NS-237 slice 4, ADR-0025) is `src/mail/`: `writeReplyDraft` creates an approved reply as a
Gmail draft and never sends. Only `src/mail/` imports `drafts.ts`, `message.ts` or `access.ts`
(the package entry may export the token type), and nothing there names a send, update or delete
on drafts or messages (its boundary test and the runtime `requestAllowed`). Never widen either,
never hand its `GmailComposeAccess` to code that reads mail, and claim the decision in the
ledger before `drafts.create`. Since NS-428 both writers ask the switch and the stored breaker
(`refusedUntil`, never `acquire`, which would take the probe) before the claim, and only a DRAFT or
SENT message, never a received one, counts as the marked draft. Its token comes only from `authorizeCompose` (`consent.ts`,
slice 5): `gmail.compose` alone, PKCE, no refresh token, scopes from Google's answer, and a grant
with any other scope refused. It exchanges the code itself: never give it a caller-supplied
exchange or export its test seam (`authorizeComposeWith`), since the raw answer holds the token.
For the same reason no `src/mail/` function takes a `fetch`-shaped port, and no code outside tests
replaces the global `fetch` (the boundary test). That stops the API handing out the token; it is
not process isolation, so review any new code that touches the global `fetch`.
Never add `include_granted_scopes` or a second scope.
Since NS-538 (ADR-0085) `writeOutreachDraft` (`src/mail/outreach.ts`) writes an approved outreach
note as a draft in a new thread: `drafts.create` with `raw` alone, the only new request the
allowlist takes. It makes `writeReplyDraft`'s checks in the same order, also refuses a decision
that isn't Paul's own (`NotByPaul`) and answers to the `outreach_send` switch; after the claim it
reads the note, asks the Gate and both switches again right before the one create. Its message has
no approval marker. A claim with an attempt in doubt writes nothing (`OutcomeUnknown`): a new
thread has no thread to search for the draft, so never create a second one or search Paul's mail
for it. Only its own attempt, and only when it knows nothing was made (refused before the request,
a 4xx or 429, its last check refusing, or past `DRAFT_WRITE_BUDGET_MS` before the create), is
marked (`markNothingWritten`), and only Paul's Try again on the "can't tell" letter clears doubt
(`claimOutreachDraft`). Never mark a 5xx, a missed answer or another run's attempt. It never
sends, and Forget can't take a draft back out of Gmail (no delete scope). Since NS-538 slice 4c-3 a follow-up is verified
under its own subject (`outreachFollowUpSubject`), chosen from the stored note's `followUp`: a
wrong reading meets the other subject and is refused, never written under the first note's OK.
The Calendar Gateway's writer (NS-241 slice 3, ADR-0031) is `src/calendar/`, built the same way:
its token `CalendarWriteAccess` comes only from `authorizeCalendarWrite` (`calendar.app.created`
alone, PKCE, no refresh token, a wider grant refused), only `requests.ts` reads it back
(`calendarBearer`), and only `src/calendar/` imports `requests.ts`, `access.ts` or `consent.ts`
(the package entry may export the token type and the consent entry point). Its only Google calls
are creating the Northstar calendar, the marker lookup and `events.insert` with `sendUpdates=none`
and a body of exactly `id`, `summary` (a fixed title), `start.dateTime` and `end.dateTime`
(`requestAllowed`, the boundary test). Never send attendees, conference data, a description,
location or reminders on an event, never update, move or delete, and never widen the allowlist
without amending ADR-0031. Since slice 4 its one entry point is `writePrepPlan`
(`gateway.ts`): it reads the plan only from `prep_plan_request` (`readPrepPlan`), re-hashes it, calls
`verifyApproval` first, withdraws by `gateway` on a reschedule, and claims the decision before the
first Google call. Event ids come only from `prepEventId`, and the calendar id only from the
stored row, the marker lookup or `createCalendar`, never from a caller.
Its one caller is `funnel prep` (NS-241 slice 5, `packages/funnel`). That command asks consent
only when an approved plan is waiting, keeps the token in that run's closure, and passes only
`readApprovedPrepPlans`' ids. Never hand the writer's token to the read-only Calendar client or
store it. With `--busy-from-calendar` (slice 7) the same run may also ask the read-only
`authorizeCalendar` for busy time: a separate token in its own call, through the client's
`listBusy` (NS-359), which gives a timed event's start and end or an all-day event's two dates
and nothing else. Never pass an event's title, attendees or id onward, and never mix the
two tokens.
The web push sender (NS-193, ADR-0032) is `src/push/`: pushes to Paul's own browsers only, never
anyone else, and a push never acts on anything (approving from a push, #180, still needs the
session or a passkey assertion). Every push passes `endpointAllowed` (`packages/domain`, `push-endpoint.ts`, since NS-193 slice
2) before anything else (never widen its host list without amending ADR-0032), then the `push` kill switch and breaker. Its
payload is only a `PushPayload` (`packages/domain`): fixed codes and ids, never a URL, company,
job title or email text. Its crypto (`encrypt.ts`, `vapid.ts`) must keep RFC 8291 Appendix A's
vector passing, and the VAPID private key stays a `KeyObject`, never logged or put in an error.
Other gateways (GitHub) don't exist yet: if you are about to create one outside its ticket, stop
and ask Paul.
The Gmail label writer (NS-229, `packages/inbox/src/labels/`, ADR-0027 **Rejected**: no caller,
no code may request `gmail.modify`) only adds
Northstar's fixed labels: never widen it to send, trash, remove or draft (its boundary test),
and never hand its `gmail.modify` token to code that reads mail.

- Every submission goes through `submitApplication`: the apply URL's host must be the ATS's own
  and the posting id must match the one in the URL, then the Gate check (throws
  `NotApprovedError`), a re-hash of the files, `claimSubmission`, a `FormDriver` with time limits,
  then proof. After the files it asks `isPostingClosed` (NS-218): a closed posting is the
  `PostingClosed` refusal, nothing claimed. Before the claim it asks the `auto_apply` and `adapter:<ats>` switches and the
  `ats:<ats>` breaker (NS-206, `guard.ts`); held back is the `HeldBack` refusal with nothing
  claimed, so a later call retries. After the browser step only a timeout counts against the
  breaker, a page the ATS served is it working, and a browser crash isn't reported. A live claim
  is never touched (`InProgress`). A claim older than 15 minutes becomes
  `needs_human` (`outcome_unknown`) and is never retried; `closeStaleClaim` (`stale.ts`) does
  that for both a repeated call and `sweepStaleClaims` (NS-143). The sweep also finishes the
  move of a claim the ledger closed but whose application never followed (NS-177,
  `listHalfClosedClaims`), with the same keys, and the move of a run that recorded its ending
  but crashed at `submitting` (NS-376, `listHalfFinishedClaims`). A proof write that throws falls
  back through `keepProof` (cleaned of NULs, then without the screenshot); never drop the page
  or typed values to save a write, and never record a submission it didn't confirm. Status moves use the
  `application:<id>:apply:<submissionId>:<to>` key namespace (`applyMoveKey`). Pacing limits
  are an `ApplyLimits` from `loadApplyLimits`, given to `dbPorts`; never per call.

- The handoff pre-fill (NS-192) reads the approved package only through `readHandoffPackage`
  (`packages/db`), or since NS-411 (ADR-0051) `readHandoffFill`, which makes the same checks for a
  general filler package and gives only its labelled first-page values and where to fill them. It re-checks the handoff (open, the candidate's), the approval
  (`verifyApproval` for the stored package's subject and hash) and the package's own hash on every
  read. ADR-0029 (Accepted, option 2) allows serving it only with a one-time, 2-minute grant from
  Paul's own session plus the extension token; never on the token alone, and never widen that.
  Since NS-522 (ADR-0080, accepted option 1) Paul's session may instead arm one application for
  10 minutes, which the extension's one-click match serves once (`fill-match.ts`), through the
  same `servePrefill` read; an arm is the grant, so the token alone still reads nothing.
  Since slice 2 the API's `prefill.ts` is that one place: it consumes the grant before any read. Never hand a package to the browser
  from anywhere else, never trust a package the caller sends, and never put a field value in a
  span, log, event or error. The extension fills; it never submits or touches the challenge
  (ADR-0003). Since slice 4 (ADR-0030) the grant reaches the extension only as a code Paul copies
  from the "Needs your hands" card and pastes into the popup: never a URL, cookie or storage.

- The browser driver (NS-142, ADR-0028) lives in `src/apply/browser/`. Only `launch.ts`
  imports `playwright-core`, and it never downloads a browser: the worker passes the installed
  one's path. `openDriver(hosts)` gets the adapter's own hosts, and the worker hands the gateway
  a `deferredFormDriver` (NS-225) that launches only on the first open and does nothing after
  `close()`. The optional `onStep` port (NS-225 slice 4) only reports which browser step starts:
  never pass it a value, URL or page, never let it decide anything, and keep a throwing hook
  ignored. The driver only reports what it sees: a challenge is never solved, and there is no
  stealth or fingerprint change. A form it can't fill or submit safely (`formProblem`, NS-255:
  fields with neither a name nor an id, comboboxes it can't type into, ids that aren't one
  control's alone, no single visible submit, a hidden or CAPTCHA-tied submit, but for NS-467's Lever
  shape) is no form: refuse,
  never type into or press around it. Handling one of those needs its own spec. NS-316 slice 2 is
  that spec for id-only fields and react-select comboboxes:
  - a combobox gets only one option whose text is exactly the approved label, in the listbox its
    `aria-controls` names, checked afterwards and again before the click;
  - react-select's stand-in is skipped only when it is marked (`tabindex="-1"` or `aria-hidden`)
    and follows a required combobox with only `type="button"` buttons between;
  - a `method="get"` form's native submit is aborted;
  - a submit button that overrides how the form is sent (`formmethod` and friends) refuses it;
  - the clicked option is a plain element with no button, link, label or control above it.

  Never loosen these to match an option by containment or to guess an unmarked input.
  The form is read again right before the click (NS-256); any check added to `open` must hold
  there too, since a page's script can change the form in between. It stays on the adapter's hosts, and after `close()` it takes no
  further browser action. Its tests run on the fake page and stand-in DOM in
  `src/apply/browser/test/`, never a live site.

- The stored read-only Google grant (NS-320, ADR-0040) is sealed and opened only by
  `src/vault/google-grant.ts`, and used only in `src/google/`: `googleReadAccess` (an access token
  for one run, behind the `google_reads` switch and the `google` breaker on Google's token
  endpoint, whose failed report never throws the token away; a grant with any scope but exactly the two read
  scopes is revoked at Google at once, and one Google answers `invalid_grant` for is marked
  broken; neither is used again) and `revokeGoogleGrant` (a broken grant too, by its id). Its seal
  has its own domain and is bound to its row id: never seal or open it with the vault's domain.
  The refresh token goes only to Google's token and revoke endpoints, through the global `fetch`:
  never a fetch-shaped port, a return value, a log or an error. It never covers a write: since NS-415
  (ADR-0052) writes have their own stored grant, below, and still the Gate. Connecting (NS-320 slice 2) goes
  only through `googleConsentUrl` and `finishGoogleConnect` (`src/google/connect.ts`). The code is
  swapped inside the gateway, and anything but exactly the two read scopes with a refresh token
  is revoked and never stored. The API holds only the `state` and verifier, never a token. Never
  add `include_granted_scopes`, and never connect on the per-run consents' client.
- The stored Google write grant (NS-415, ADR-0052) is the read grant's twin, never mixed with it:
  sealed and opened only by `src/vault/google-write-grant.ts` (its own domain,
  `northstar-google-write-grant:v1`, bound to its row id) and used only in `src/google/writes.ts`
  (`googleWriteAccess` behind the `google_writes` switch and the `google` breaker; connect through
  `googleWriteConsentUrl` and `finishGoogleWriteConnect` on its own OAuth client; Disconnect through
  `revokeGoogleWriteGrant`). It holds exactly `gmail.compose` and `calendar.app.created`: anything
  else is revoked and never stored or used. Its access token, a `GoogleWriteToken`, is unwrapped
  only by `src/mail/stored.ts` (`storedComposeAccess`) and `src/calendar/stored.ts`
  (`storedCalendarAccess`), straight into the writers' own token types; the entry never exports the
  raw token, and nothing on the read path names the write grant (the boundary test). It changes
  only where the writers' token comes from: `writeReplyDraft` and `writePrepPlan` keep every check.
- The credential vault (NS-122, ADR-0010) is sealed and opened only in `src/vault/`. Never export
  `src/vault/open.ts` from the package or import it from outside `packages/gateways/src` (a
  boundary test enforces this, CRD-002, as it does for `createDecipheriv`, the master key's bytes
  (`keyBytes`) and `vault_secret`). Call `useTenantPassword` only after `verifyApproval` for
  the action it serves, keep the result a `VaultSecret`, and `reveal()` it only where the browser
  types it.
  Paul's own reveal (NS-182, ADR-0024) goes only through `revealTenantPassword`, the one opening
  the package exports. It makes its own approval, so its caller must be the API after a fresh
  passkey check; the boundary test lists the only files that may name it. Since NS-230 the one
  API file is `apps/api/src/vault-reveal.ts`; adding any other needs Paul's approval. Since
  NS-245 its passkey challenge is bound to the tenant it was issued for, and no other `apps/api`
  file but its test and `bin.ts` may import `@northstar/gateways` (the boundary test).

- Employer accounts (NS-124): before creating an account on a tenant, register it
  (`registerTenant`) and call `beginAccountCreation`. Only the caller it returns `creating` to may
  create one; `AlreadyStarted` means sign in or wait (ACC-006). A tenant Paul marked "I already
  have an account here" (`paul_owned`, NS-322) never goes back to `none`: never create there,
  and never route around `PaulOwned`. Decide every notice with
  `decideConsent` and keep each accepted one with `recordConsent` (ACC-008).
  A step that makes a site send a verification email waits for it only through the
  `VerificationPort` (NS-322 slice 5b, ADR-0040 item 6): `open` before the step, `wait` after,
  `resend` pressed at most once (VER-006). Never read mail any other way in an account step, and
  `reveal()` a code or link only where the browser types or opens it.
  Workday's account pages (NS-322 slice 2d) are acted on only after `checkWorkdayView` recognizes
  the expected view, and only through the markers it answers, scoped to the one dialog
  (`[role="dialog"] [data-automation-id="…"]`, exactly one match) and read again right before each
  press or keystroke: press its `click_filter`, never the hidden submit behind it, never fill the
  robots-only `beecatcher` field, never tick a box the check didn't answer, and never sign in
  through a third party. The answered agreement box (`createAccountCheckbox`) may be ticked though
  Workday doesn't mark it required (Paul, 2026-12-09, `specs/NS-322/spec.md` open question 3), but
  only after its notice is decided by `decideConsent` and kept by `recordConsent`; never any other
  optional or marketing box.
  Hashing a notice takes the `richText` at the place the check answered, never the first one.
  The account steps run only through `runAccountSteps` (`accounts/run.ts`, NS-322 slice 3a), in
  ADR-0039 item 3's order: registry first, then `beginAccountCreation` with the run's claim. A
  password is opened only through `useAccountPassword` with the run's claim id (slice 3c), never
  `useTenantPassword` under a decision id the caller names (a boundary test keeps
  `useTenantPassword` and `openSealedSecret` to the vault's own files and `dbVaultPorts`). Seal a
  new password before the sign-up page is filled, and a reset's new password after its email came
  but before it is typed. Never create or reset for a `sign_in` package, or step on another run's
  live claim. Never put a password, email or code in its outcome, span or error.
  Bind the engine only through `dbAccountPorts` (`accounts/ports.ts`, slice 3d-1), which keeps
  each write on its own path; never give it a port that writes the registry, vault or consent
  another way.
  Workday's side is `createWorkdaySite` (slice 3b). Never give it a marker, a result page or a
  sender domain no recording shows: until one is recorded, a press answers `unknown` (Paul's).
  The reader's counts don't see inside shadow roots, so at action time "exactly one match" is
  Playwright's own locator count (a strict locator), never only the reader's. A marker comes only from a recorded page; change `WORKDAY_MARKERS` only with a new
  recording, never from a live site's guess.

- Every page fetch goes through `safeFetch` (https only, public addresses on every redirect,
  2 MB, 15 s). Never call `fetch` on a pasted link directly. Whole-board listings (NS-115,
  `boards/list.ts`) pass `BOARD_MAX_BYTES` (10 MB); nothing else does. A listing that pages
  (Workday, SmartRecruiters, NS-374 item 30) reads at most its `*_MAX_PAGES`, and a posting's
  details (`readPostingDetail`) are read only from the `detail` reference the list built from its
  own checked fields, never from a link in the answer, only for a posting the poll will save, at
  most `MAX_DETAIL_READS` a board a pass. A failed details read never stops a posting being saved.
  The description backfill (#794, `boards/backfill.ts`) reads details only from a reference
  `detectAts` rebuilds from a job's stored ATS link, at most `BACKFILL_PER_PASS` a pass, behind the
  `source:<ats>` switch and its own breaker `source:<ats>:details` (`detailsBreaker`, never the
  one Paul's boards use); a posting that answered is recorded once and never read again.
- Board polling (`poll.ts`) never throws for one board: a failure is that board's result, it
  backs off, and after 5 failures it is quarantined (RES-002/003). Since NS-374 item 33 a
  quarantined board is still probed on its own, once a day (`QUARANTINE_PROBE_MINUTES`) or once a
  week when its last answer was gone (`GONE_PROBE_MINUTES`), under the same switch, breaker and
  lease, at most `QUARANTINE_PROBES_PER_PASS` a pass; a probe that works puts it back to `ok`
  (`source.retried` by `system`), and Paul's retry checks it now. Never probe it sooner, more a
  pass or outside its guard. A board
  gone for good (`boardGone`, NS-357: a 404 or 410, or a permanent `FetchRefused`; never the HN
  thread) is quarantined on its second failure in a row and, Paul's own too, never counts against
  its breaker (Paul, 2026-12-09); never name a failure that may pass (no answer, 429, 5xx, a
  lookup) gone.
  Before each read it checks the `source:<ats>` kill switch and breaker (NS-147); a board held
  back is not recorded and stays due. Only the board read reports to the breaker, never a save.
  A pass reads only while it holds the candidate's board-poll lease (NS-356, `store.lease`):
  taken first, renewed before each board, released in a `finally`. Never read a board without
  it, and never take it on the caller's clock (the database's `now()` decides expiry).
  A permissive feed is a watch too (NS-282): the HN "Who is hiring?" thread is read only through
  HN's public Algolia API, and its comments are untrusted text that plain code reads by HN's own
  first-line convention (a comment that doesn't follow it stays a draft); never a login, never
  another HN page, and never a source whose terms forbid automated reads. An RSS, Atom or JSON
  Feed (`boards/feed.ts`, slice 2) is read the same way: XML only through `fast-xml-parser` with
  `processEntities: false`, any DOCTYPE refused, and its items' links kept only when https and not
  on a prohibited site. Never expand entities, never follow an item's link at poll time, and keep
  the untrusted-text rules in `boards/text.ts` for both. Every YC host but `news.ycombinator.com`
  and every Work at a Startup host are `prohibited` (NS-288): changing that needs their terms read
  and quoted first (#477).
  Automatic discovery (NS-317) reads posting text only through `boardsIn`: plain code, link
  shapes `detectBoard` and `detectAts` already accept, never a request, model or link it can't
  name as an ATS board. A discovered board is polled like any other: tier 3, behind its
  `source:<ats>` switch and breaker. Never widen it to other hosts without reading their terms
  (ADR-0003).
  Common Crawl's index (NS-330) is read only through `newestCrawl` and `crawlBoards`: the fixed
  host patterns, `index.commoncrawl.org` only (an answer from another host is never parsed), behind
  `source:commoncrawl`. A crawled URL is a name for `boardOf`, never fetched. Seeding (`jobs
  discover`) and polling a found board use the found boards' own breaker, `source:<ats>:found`
  (`foundBreaker`), never the `source:<ats>` breaker Paul's own boards use (the switch is shared),
  and report a gone board or our own refusal as answered (`atsAnswered`): crawled names are often
  stale. Found boards are polled after his, at most `FOUND_POLLS_PER_PASS` a pass.
  The job-data provider (NS-514, `jobdata/`, terms in `docs/job-data-apis-terms.md`) is called
  only through `requestJobData`: its own fixed https host (not `safeFetch`, which it doesn't need
  for a fixed host), the career-site endpoints in `JOB_DATA_ENDPOINTS` with allowlisted query
  values, never `active-jb` or another job-board feed, the key only in the `Authorization`
  header, `redirect: "error"`, `JOB_DATA_MAX_BYTES`, behind `JOB_DATA`, the daily and monthly
  caps, and the `source:jobdata` switch and breaker. Keep only `parseJobs`' normalized fields,
  never an `ai_*` or `org_*` field or the raw answer, never feed what it returns into `boardsIn`
  or the watchlist (§9.7), and never name the provider in the UI. Since NS-527 `active-ats` also
  takes `title` and `location`, only as `PHRASES` (quoted phrases joined by " OR ", each 1-80
  letters, digits, spaces or `.,'&+#/()-`), built by `providerQuery` from Paul's preferences;
  never widen that pattern to the provider's operators, and never ask without a title.
  A company's own site (NS-283, `research/site.ts`) is read only through `readCompanySite`: a
  domain Paul entered, `companySiteTerms` declared first, `robots.txt` asked first, the home page
  only, through `safeFetch`, and dropped unless it ends on that domain or its `www.` name (whose own
  robots.txt is asked too). Its text is only quoted
  with the page's URL; never follow its links, read a second page, or take a domain from a
  posting or mail.
  Paul's own site (NS-530 slice 6b) is read only through `readProfileSite`
  (`profile-scan/site-read.ts`): the one https URL he typed, on his click, terms declared first,
  robots.txt asked first and obeyed for that exact path (`robotsAllowsPath`, RFC 9309: longest
  match, Allow wins a tie; the company read keeps its home-page rule), through `safeFetch`, and
  dropped unless it ends on the same host or its `www.` name (whose robots.txt is asked too). A
  shared host is allowed (it is his page), an http: address is never read (`site_not_https`), a
  redirect to a port is another site, every fetch passes `hideHost` (his domain names him, so
  its span says `hidden`), and only `auditSiteHtml` reads the page: never store, log or follow
  anything in it.

For every gateway (the Apply Gateway now, the others when they land):

- A gateway calls `verifyApproval` (NS-119) at the moment it acts, never when it enqueues, and
  passes the SHA-256 of exactly what it is about to send. One approval, one send: the Apply
  Gateway keys each submission `application:<id>:submit` and refuses a second one for the same
  requisition. An `UndoWindowOpen` refusal becomes a scheduled retry at `effective_at`
  (ADR-0007), never a silent drop. Since NS-211 the Apply Gateway answers the Gate's
  `ContentChanged` (and nothing else, never its own transient `FileChanged`) by withdrawing the
  approval: `requestOfDecision`, then `withdrawApproval({ by: "gateway", newContentSha256 })`,
  then it still throws. It writes no ledger row (that would block the resubmission); the
  `approval.withdrawn` feed line is the visible item, and a refused withdrawal is on the span,
  so the caller must surface the thrown `NotApprovedError`. When the refusal is the approval's
  open undo window (NS-234), the error's `retryAt` is the window's end: the caller comes back
  then (the worker waits it out), never drops it.
- A gateway call without a verified `approvalId` or `policyDecisionId` throws. Look the approval
  up server-side; never trust an ID the caller merely asserts. Test the refusal.
- Every side effect has an idempotency key (`application:{id}:submit`, `email:{draftId}:send`).
  A retry after a crash must not double-submit or double-send; prove it with a test.
- Timeouts, jittered retries and a circuit breaker per dependency (each ATS domain, Gmail,
  Calendar, GitHub). Breaker state shows up in the health model.
- Adapters fail into quarantine and assisted apply, never into a silent drop.
- A package's `extraFiles` (NS-374, #794 item 11) are files Paul added for that application's other
  upload fields. Re-hash each before the claim (`FileChanged: extraFile`), and upload it only into
  its own field when the form shows that field as an upload. Never put one in a field the adapter
  or the field map fills, and never name it from the employer's label.
- Greenhouse's and SmartRecruiters' confirmation markers need the confirmation page's URL and its
  visible words (NS-387); a new or changed marker must too. Never text alone, which a job
  description or a re-shown form can carry. Since NS-395 a marker reads only `visibleText`, the
  words the browser showed (`innerText`, read by `readShownWords` right after submit and checked
  by `shownWords`), through `shownText`: never the saved HTML, where a page script can hide or
  fake what a person sees. Never read a marker from `html`, never use `textContent` (it keeps
  hidden text), and never trust the reader's answer unchecked. Lever's still matches on less,
  since it can't submit yet (#794 item 5); tighten it before it can. Ashby's (NS-401 slice 3) needs
  the posting's `/application` path, and the general filler's `isAshbyConfirmation` also needs that
  exact approved page, its form and submit button gone, and the words shown after the click but
  not before it: never relax any of these.
- No CAPTCHA solving, stealth plugins, fingerprint spoofing or credential storage. After the one approved Ashby
  press, the signed-in user can act on the visible reCAPTCHA or a dedicated email check
  for up to two minutes total. Bind the action to the original page and session. Require
  formless email controls. Never persist codes or puzzle images. Suppress the screenshot
  and keep only the receipt excerpt after live verification (but for NS-595's one case, below). The same holds on a hosted Lever
  posting for the one visible hCaptcha frame named `frame=challenge` (NS-533, `LIVE_CHECKS`): no
  email code there, and the site's script sends the form from that one press. Since NS-563 that
  frame may be a child of hCaptcha's own `frame=enclave` frame, itself a direct child of the page
  (`livePuzzle`): only the one puzzle shown counts, checked in both documents with nothing over it,
  two shown side by side offer nothing, and one covered by another is not shown. Never take a
  puzzle frame nested any other way, or on another site, without a reading of its live page.
  Unresolved challenges
  return `needs_human` with a deep link. The Apply Gateway passes the package's apply URL to
  `recordNeedsHuman`, which opens a handoff for Paul on a challenge reason (NS-121), on
  `unmapped_required` (NS-361), passing the missing fields' names only, never a value, and since
  NS-383 on every other stop after the browser was reached (never `status_conflict`).
  A challenge is read only from what the page shows (`collectPage`, `challengeOf`): since #794
  item 6 also DataDome's frame from `captcha-delivery.com`, matched by its parsed host, never its
  script or a substring. Only the user can complete a challenge. Never retry Submit.
- Human pacing: one submission at a time per ATS domain, with daily caps. Since NS-389 both
  drive paths call `recordSubmitPressed` (through `pressRecorder`) right before `fillAndSubmit`:
  only a press uses a daily slot and the gap. `submitGeneric` also records one before the account
  steps, which press on the employer's site. Never click before it is recorded, and a refused or
  failed record presses nothing (`driver_error`; before account steps, an `account` handoff).
- A submission that stops after its browser opened keeps what the browser saw (NS-358):
  `drive` and `driveGeneric` record each step's fixed code (`traceRecorder`) and take the last
  page's screenshot before the browser closes (`lastScreenshot`, 10 s, a PNG within 5 MiB or
  nothing; the deferred drivers never launch a browser for it). A driver's `screenshot()` stops it
  first: no new action starts after it, as after close. An action already under way can't be
  stopped that way, so none is taken after a step timed out (only closing at once cuts that off).
  Call it only when ending. `keepDiagnostic` stores them
  through `recordDiagnostic` after the ending is recorded: best effort, never holding the ending
  up, and its span says only `stored`, `trace_only`, `skipped` or `failed` with a code or class.
  The screenshot may show Paul's typed details: never put it in a span, log, event or error.
- A general filler package (NS-316 slice 6, ADR-0034) goes only through `submitGeneric`
  (`src/apply/generic.ts`), in the deterministic path's order: the apply host by `genericHost`
  and the form's action host, `verifyApproval` for `genericPackageSha256`, the resume by its hash
  (uploaded as `resumeFileName`, never the package's name) and, when the package names one
  (NS-390), the cover letter by its hash (uploaded as `coverLetterFileName`, only into a first-page
  field its map gives the `cover_letter` key), `isPostingClosed`, the `auto_apply`
  and `adapter:generic` switches and the per-host breaker `ats:generic:<hash>` (the first 16 hex of the host's SHA-256: a punycode host's `--` breaks the name rule, and the site's name stays out of the table), then one claim.
  A package with an account step is refused right after the Gate (`AccountStepNotBuilt`, slice
  8c) unless the `accountSteps` port is bound (NS-322 slice 3d-2a). Bound, its `precheck` runs
  before the claim (a wait or hold claims nothing), and after the claim the account steps run
  first on the same browser session; only `ready` reaches the form, and every other answer hands
  off before the form is opened. Never fill the form after an account stop, and never take the
  tenant from anywhere but the loaded package. An account stop's handoff is recorded at the `account` stage
  (slice 3d-2c), and only such a stop: a stop at or after the form is the `form` stage.
  The steps see the site only through the driver's `accountSite` (slice 3d-2b): the same page,
  loaded through `open`'s checks, Workday only and only for the apply URL's own tenant, every
  action behind the driver's guard. Never hand the steps another page or a host the package
  doesn't name.
  Its browser is a `GenericFormDriver` bound to the apply host alone; the read form must hash to
  the approved first page (`fieldListSha256`) before anything is typed. Read again after filling,
  it must still be that form (`sameFormAfterFill`): the only change allowed is a box group the
  fill ticked losing `required` (NS-493), never another. Lever's location box (NS-494,
  `lever-place.ts`) is a place lookup: type the approved place a key at a time and click the one
  suggestion that is it (its words, or its words and Lever's three-letter country code; failing
  those, Lever's coded spelling of a "City, Region[, Country]" place, `leverPlaceForms`, NS-495,
  then the same place's other spellings, `placeSpellings`, NS-599), never the first row, never a
  key; read back that the pick took. Every ending after submit is a
  handoff except Ashby's confirmation (`isAshbyConfirmation`, NS-401 slice 3): never record a
  generic submission as submitted on a guess, and add another site's only from a real page. Its page reader (slice 7a) is `collectGenericPage`, self-contained like
  `collectPage` (a test runs it from its own source), checked by `checkGenericCollected`. A
  label with a hidden character or lookalike letters is read as none. An option it can't show
  refuses the whole form, never dropped, since options are picked by place. Comboboxes, submits
  and challenges stay `collectPage`'s to judge.
  Ashby's form-less page (NS-373) is read only by `collectAshbyPage`, checked by
  `checkAshbyCollected`: only the one application container outside the survey, only the shapes
  its recordings show, a locator naming exactly its own control in the page, and anything else
  unreachable. Only it may pass `extraKinds` (`combobox`, the location box) to
  `checkGenericCollected`; never let the general reader report a combobox. Change its shapes only
  with a new recording.
  Oracle Recruiting Cloud's apply pages (NS-391 slice 3a) are read only by `collectOracleView`,
  checked by `checkOracleView`: only the views and block kinds its recording shows, anything else
  refused, the honeypot never a field. A combobox row is picked only by `oracleChooseRow`'s exact
  match in the list its `aria-controls` names. Change its shapes only with a new recording.
  Signing in there (slice 3b) goes only through `runOracleSignIn` and `createOracleSite`: the
  terms notice kept by `recordConsent` before its box is ticked, never the notice's own "Agree",
  the verification window opened before Next (which sends the email), only a code typed, never a
  link opened, and never the email, notice or code in an outcome, span or error.
  Its sections (slice 3c) are filled only through `fillOracleSections` and
  `planOracleSection`: every value from the approved package's `laterPageValues` (within
  `maxUses`) or its signature, an employer question only through the `KeyForQuestion` port and
  only with an exact Yes or No the page offers, every value read back and the section read again
  before Next. A required field nothing fills and an answer the site kept that Paul never approved
  stop before Submit (since slice 4c Paul's saved tiles pass untouched); never press Submit there, never
  guess a field the recording doesn't name, and never type into one the plan didn't name.
  An Oracle package (NS-391 slice 4, the generic package's `oracle` part), or any package whose
  apply URL `oracleTenantOf` reads, is refused by
  `submitGeneric` right after the Gate (`OracleNotBuilt`), before any file is read or claim taken,
  while the `oracleSteps` port is unbound; bound (slice 3d), it is driven only by `driveOracle`,
  behind `adapter:oracle` too, after the claim and the press record. Never let the general
  driver open its email step, whose Next sends a real email, and never press its Submit but
  through `createOracleSite`'s `submit`, once, after the walk's own checks, within the run's
  budget. Its e-signature is only the part's `signature`, which the Gate makes from Paul's
  stored name; the last page's `fullName` takes only it (the values never hold Paul's full name,
  so never map that locator to a value), and a null signature stops before the
  signature page, never an empty name. To approve words the signature since slice 4b-1. Since
  slice 4c a combobox is filled only by `choose` (all but the value's last character typed, then
  the one shown row whose whole words equal the value, read back as the whole value, so typed text
  alone never passes, but for the fallback below), never by containment, Escape or the highlighted row. Only when the shorter
  text shows no exact row is the whole value typed once more (a list that answers only a whole
  value, such as ZIP codes; the site's own check before Next then guards that pick), and a list
  showing no row at all is opened once with the box's own shown `button[type="button"]`
  `<id>-toggle-button`. A Yes/No label is pressed only when its radio's id is that element's alone
  in the page. Those presses,
  the row's click and a Yes/No label's are made in the page (`tapInPage`), so the cookie banner
  can't take them; Next, Verify and Submit stay Enter. The `KeyForQuestion` port is bound only to `keyForOracleQuestion`
  (`packages/pipeline`): never a looser reading of an employer's question. An address part
  (slice 4b-2) is an approved `laterPageValues` entry like any other: the planner fills an address
  box only from it, by the recording's own names.
  On `jobs.ashbyhq.com` the general driver fills that page (slice 2b) only through the reader's
  locators, page-wide with exactly one match, `ashbyChoose` and `ashbyValueOf`
  (`browser/ashby-fill.ts`: inside the application container only). It presses a Yes/No button
  only when it isn't pressed yet and reads `aria-pressed` back, and presses only Ashby's one
  submit button. The location box (NS-401) takes only the approved `current_location` text: type
  it, then press with a real pointer the one suggestion in the list its `aria-controls` names
  whose shown words equal it (spacing and case aside, `ashbyPickPlace`; failing that, one of the
  same place's spellings, `placeSpellings`, NS-599), require the box to keep
  it with the list closed (`ashbyPlaceSettled`: typed words alone never pass), and read the box
  back before submit. Never match
  by containment, take the highlighted row, press Enter or pick a suggestion by place. Since NS-401
  slice 2 an Ashby job's apply page is only `ashbyApplyUrlOf`'s, built from the job's own Ashby
  source: never another company's page on that shared host. That host also needs `adapter:ashby` on
  (`genericExtraSwitches`). Never fill the survey or the autofill uploader.
  Its browser driver (slice 7b) is `createGenericDriver` (`browser/generic-browser.ts`):
  - **Ports:** its `AddressChecks` are required ports, never optional. They check the apply
    host's address before `goto`, and every request's host name once per name per session (at
    most 500 names).
  - **Requests:** the guard sits on the browser context (`GuardContext`, a required port), never
    the page alone, and covers WebSockets. It aborts any request to `localhost`, to a non-public
    IP literal, or to a name that resolves to one.
  - **Known gaps:** it can't see a server's redirect hops, and DNS rebinding beats it. The
    checking proxy closes them (ADR-0042), so the driver is only ever launched through
    `launchGenericDriver` / `launchGenericBrowser` (slice 7c): the proxy first, then Chromium
    with `GENERIC_PROXY_BYPASS` (`<-loopback>`) and `GENERIC_BROWSER_ARGS` (WebRTC on proxied
    connections only), service workers blocked, then `webRtcHeld` before any site is opened. Never
    start its browser another way, drop any of these, skip the WebRTC check, let a failed proxy
    start fall back to a browser without one, or take a replacement proxy from a caller (only
    `proxyPorts` for tests). Never switch it to `launchServer` (#678 decided against it): its
    endpoint path is served at `GET /json`, so any local process could drive the submission
    browser (NS-343). A browser that won't close is left running, cut off by the closed proxy, and
    reported through the session's `onLeftRunning` hook (the error's class only); never kill it
    by a shell command or let the hook keep the proxy open (NS-346). The worker binds
    `genericAddressChecks` (`packages/sources`' real rules); never a looser stand-in.
  - **The proxy** (`browser/checking-proxy.ts`) takes only `CONNECT` to port 443, resolves once,
    through c-ares (never `dns.lookup`), requires every answer public and dials only checked
    addresses. A throwing port is a 502, never an uncaught error. It never terminates TLS,
    and it never forwards plain http or ws. Never widen it to another port or scheme, and never
    put a host, address or URL in its span.
  - **Form choice:** it judges the generic reader's own form index with `collectPage`'s
    `formProblem` and never calls `pickForm`.
  - **Before the click:** it reads every value back and reads the form again, and a mismatch
    presses nothing.

  - **Sites Paul applies to himself** (NS-393): it refuses every `byHandHost` (Google's and
    Deloitte's apply hosts) before loading, whatever its ports say. Never open one, sign in there
    or record a page behind its sign-in: Paul does those himself. Since NS-464 that includes
    `jobs.apple.com`, whose apply flow needs an Apple account. Only the main frame is held to
    this; a resource another site embeds from those hosts loads cookie-free in the fresh context.

  Never relax any of these to fill a form.
  Later pages (NS-162, ADR-0034 item 6) are filled only through the `mapLaterPage` port, from the
  package's approved `laterPageValues`. Each value must be exactly the approved one (a choice only
  an equal option), used once a page and within `maxUses`. A later page is pressed only when every
  required field mapped and at least one field takes a listed value, never when it is a page already
  pressed or page 1 back with any of its controls, and each press is recorded first. The gateway
  checks the mapper's answer again (`laterMapProblem`) and presses nothing on a breach. The run
  stops at `MAX_GENERIC_PAGES` and within `GENERIC_RUN_BUDGET_MS`, counted from the claim. A key's
  uses count page 1's map too. Since slice 2 the producer lists only Paul's plain settings
  (`LATER_PAGE_PLAIN_FIELDS`), and the Gate refuses any key `laterValueNeedsTick` names (APPLY-012,
  keyed and eligibility settings, banked answers) unless Paul ticked it: only his edit,
  `tickGenericLaterValues`, derives a package with `{ ticked: true }`. Never set that option on any
  other path. Never fill a later page from anything but the list, and never press a
  page that takes nothing from it (a newsletter box on a thank-you page).
  Its one read before approval (slice 8b) is `readGenericPage` (`src/apply/generic-read.ts`): one
  open and a close, behind the same switches and the host's breaker as `submitGeneric`, typing,
  uploading and pressing nothing. Only a timeout counts against the breaker (ours or Playwright's,
  as for a submission). A driver refusal is `bad_url` (never retried), a navigation its guard
  stopped off the apply host is `not_a_form`, and a browser that fails the WebRTC check is `off`. Never let it fill
  or press, and never read a page with no browser bound through the checking proxy.
- A job-data provider's postings (NS-515) are stored only through `storeProviderPosting`
  (`ingest.ts`): an https link, the same dedupe and write path, and never discovery or the
  watchlist (the provider's terms §9.7), so it drops any `discover` port it is handed. Never feed
  a provider's boards, companies or links to `discoverBoard`, `boardsIn` or a watch.
- Job sources declare their terms status (`official-api`, `public-feed`, `user-session-capture`,
  `prohibited`). `prohibited` can't be enabled.
- Tests run against recorded fixtures of ATS pages and APIs, never the live site.

NS-549 (ADR-0088): every send path decides "sent" only through `verdictFor` (`packages/domain`):
`drive`, `driveGeneric` and the Oracle branch pass their own confirmation predicate as `dom`, and the
verdict sends only on a visible confirmation (`by: "dom"`) or a qualifying receipt email
(`by: "mail"`, set by `clearHandoffByMail`). Its `network` input never changes the answer: the Ashby
post-click observer's result is the span attribute `northstar.apply.network_signal` (`ok`, `failed`,
`unknown`, from `networkSignalOf`) beside `northstar.apply.proof` (`dom`, set by each send path's
caller on the submission's own span from the verdict it returned), codes only, and never reaches the
page state. A new send path calls `verdictFor` too; never decide "sent" inline or on a network signal.

NS-552 (ADR-0093): a decision by the built-in "Your profile only" rule is checked again at send by
`profileRuleSwitches` (`steps.ts`), in `submit.ts` and `generic.ts` right after `verifyApproval`:
the site comes from the loaded package only (`profileSiteOf`), a site the rule may never send on
(`PROFILE_RULE_SITES`: Greenhouse, hosted Lever, Ashby) is `PolicyNotAllowed`, and `admit()` asks
`agent:profile-send` and the site's own switch (`agent:profile-send.<site>`, off until Paul turns it
on) last, so pausing either holds the send back with nothing claimed. Paul's approval and his own
saved rules ask nothing more. Never take the site from a caller, and never let a site switch read
as on with no row.

NS-572: every `needs_human` ending, the gateways' and the stale sweep's alike, goes through
`recordNeedsHuman`, which runs the per-site breaker after the ending is recorded. A site it trips
off holds the next approved send back at `admit()` (`profileRuleSwitches`, NS-552). Never record a
needs_human ending another way, or the breaker never sees it.

NS-596 (ADR-0100, Proposed): a Greenhouse send's one `dom` signal is `isGreenhouseConfirmation`
(`greenhouse-confirmation.ts`), as strict as Ashby's. It holds only when all of these are true:
- both addresses are https on the adapter's own hosts, with no port or credentials;
- the page after is the approved posting's own confirmation (`/<board>/jobs/<id>/confirmation`, or
  the embed's own confirmation address for a board Greenhouse embeds);
- the form and every submit control are gone (`shown.formGone`);
- the words appear in `innerText` after the click and not in the words read right before it
  (`shown.wordsBefore`).

The deterministic driver records that reading for every press. Its path and words are still
hand-written (#794 item 8): correct them only from Paul's recording of a real page, never by
loosening a rule. Greenhouse's switch stays Paul's to turn on, after that recording and his
acceptance of ADR-0100.

NS-600: after the press, a page that left the form's address is watched for a receipt its script
is still drawing (`watchReceipt`): a read every 250 ms for at most 5 s, ending early once no form or
submit control is left and the shown words changed. It only reads and waits (never a click, key or
navigation), and its stop rule never decides "sent": the strict marker judges the snapshot after it.
Never let the watch press, retry or relax the marker, and never stretch it past the step's limit.

NS-436: Ashby's post-click `visibleInvalid` flag carries only a boolean for a visible invalid
control. The gateway records `validation_failed` or `unconfirmed`, retaining `no_confirmation`
and the press ledger. These diagnostics never authorize a second click or prove rejection.

NS-459: `fillOnlyApplication` fills a stored package and never presses: its press is
`fillOnlyPress`, which always throws, and its ports exclude the Gate, the ledger and every write.
Keep it that way, never open an account or Oracle step from it, and keep the real paths'
`ApplyInvariantError` if they ever end `filled`.

NS-460: a page opens at `DOMContentLoaded` (`openPosting`, the general filler's `reach`), then
`settle` gives `load` at most `LOAD_SETTLE_MS` within the budget. A `load` that never comes is never
an error or a reload: the readers poll for late forms. Never go back to waiting for `load`.

NS-461: a `not_a_form` read says why only beside its answer (`ReadNotes.why`, one of
`NOT_A_FORM_WHY`; the driver's `pageProblem()` feeds it). Anything off that list reads as
`other_page`: never pass a URL, host, label or page text through it, and never fold it into the
`GenericRead` answer or `package.needs_human`.

NS-462: Ashby's page opens within `openTimeoutFor`'s longer limit (`ASHBY_OPEN_TIMEOUT_MS`), and the
driver waits up to `ASHBY_INITIAL_FORM_WAIT_MS` for its container. The reader leaves two recorded
shapes alone, never filled: a phone entry's two texting-consent radios while both are unticked and
not required, and an optional education history entry while every control in it is empty. Never
tick a consent radio, press the education block's buttons, or widen either shape without a new
recording.

NS-466: an Ashby checkbox question whose boxes are named by their options' words (Plaid's
2026-12-17 recording) is read as `path:<field path>` only by `readPathCheckboxes`: the page's one
holder of that path, nothing else to answer in it, the title's `for` naming it, one own label per
box equal to its name, no repeated option. The filler finds its boxes by place in that holder's one
checkbox fieldset. Never locate such a box by its id, which changes on every load.
NS-532: a radio question whose radios are named `<random id>_<field path>` is found by that path too
(`pathOf`), Ashby's system questions included but never the location box: the name is new on every
load, so an answer saved under it is lost. Any other radio group keeps its own name. Before the
press, every choice question found by its path that the fill doesn't answer must be blank: a choice
the page ticked by itself presses nothing.

NS-467: Lever's invisible hCaptcha is no challenge while its frames stay hidden; a shown frame is.
Only on `jobs.lever.co`, and only for the recorded shape (one hidden CAPTCHA submit, exactly one
shown `button[type="button"]#btn-submit` reading "Submit application"), does the driver press that
button, and only while the read before the click finds the same shape. The hidden-frame reading
holds on every site. Never press it elsewhere, and never treat a shown hCaptcha frame as anything
but Paul's. Lever's receipt page says only "Application submitted!" (NS-521): those words count on
Lever's host alone, and only after the form's POST went out, since anyone can open that page. Its
cookie notice's untyped Dismiss, Accept and Deny buttons alone are left out of the "form is gone"
check there.

NS-529: on a hosted form site the form may be sent by the site's own script, seconds after the press
(Lever's, once its invisible check answers). After the press the driver watches until the page moves
on (a refused send moves it too), a check shows before the form's POST left (on Lever, a person may
pass it in the app first, NS-533) or the step's time is spent. It only watches:
never press again there, and never go back to "networkidle" alone, which returns at once on a quiet
page. `northstar.apply.form_posted` false is never a reason to apply again by itself.

NS-565: Lever's script sends the form by clicking its hidden submit, so the browser's own check of
the form runs first. On that shape (`leverPress`) the driver asks it right before the press
(`readInvalid`, checked by `invalidKinds`), and a field not valid presses nothing: stage
`form_validity`, with only `kind.reason` codes from fixed lists. Never pass a field's name, label
or value through it, and never widen it to another site without seeing how that site sends.

NS-569: when the form's POST didn't leave, the "Lever post-click form" line also says how many
POSTs the page made to the check's service after the press (`checkAsked`) and whether the check's
answer field holds anything (`checkAnswered`: true, false or `"unread"`, from `leverCheckAnswered`,
asked only while the page is still the one pressed), and how many form sends the guard refused
(`sendRefused`). Never put the answer itself on a line or span, never read it anywhere else, and
never let any of these decide "sent" or allow another press.

NS-575: when the form's POST did leave, the same line says how the site answered: `endedOn`
(`form`, `receipt`, `other`), `answer` (`new_page`, `same_page`, `waiting`, `unread`, from
`leverDocument`, read with the words before the click and again after) and the new document's
`status`. A page script can forge them, within those fixed values: never trust them, never put an
address or page text beside them, never count a send or press again on them, and never put a read
between the last checks and the press.

NS-595 (Paul, 2026-12-20): the one picture kept after a person's check is on hosted Lever, when the
form's POST left and the site answered with a new page that is not the receipt page, and only when
`collectPage` and `challengeOf` find no check of any kind on it both before the picture and again
after it (unread counts as a check). Never widen it to a receipt, to Ashby, to a form that didn't go
out, to the page that was pressed, or to a page showing a check.

NS-597 (ADR-0098, Proposed; Paul, 2026-12-20): the general filler's browser opens a real window
only when `visibleFor` says so: `WORKER_VISIBLE_CHECK_BROWSER` on, a launch bound to one
application (never a page read) and hosted Lever alone, where the guard's one form POST holds
whoever presses. Ashby's form is sent by the page's own requests, so never open a window there
without a rule that stops a send before the driver's press. Only `launchGenericDriver` sets
`visible`, and only the worker's send path passes `visibleCheck`: never the page read, and never
`fill-only`, which binds an application too. The proxy, the arguments, the context and the WebRTC
check are the same in a window. In one, the typed values are read back once more right before the
press (`readback_before_press`) and a `filechooser` listener keeps the machine's file picker
closed: keep both. Never add a flag, script or setting that hides automation, never click inside a
check, and never fall back to headless when the window can't open.

NS-468: the general reader takes a Lever question's words only from the one `div.application-label`
of its `application-question` block (never from two, one outside such a block, a hidden one, one
over more than one control, or one the field's own label contradicts), and leaves out, never fills,
an optional unticked box whose name only a hidden input shares; a ticked one refuses the form.

NS-480: on `jobs.lever.co` only, while the session is open, the guard lets non-navigation requests
to hCaptcha's own service (`isHcaptchaService`: https, default port, hcaptcha.com or a subdomain)
through, so Lever's invisible check can run; they are never the form's one POST. Never widen it to
another host or service.

NS-520: the general reader leaves out an optional text, textarea or single select the page doesn't
draw (the browser's own layout, never an ancestor's `aria-hidden`) and puts only their count on the
span (`northstar.apply.undrawn_fields`). A select goes only when what is around it isn't drawn
either. Never leave out a required field, a box group, an upload or a kind the filler can't fill.

NS-599: a place spelling (`placeSpellings`, `lever-place.ts`) names the same city, region and that
region's country, always with the country, and is matched by equal words only; a city alone or an
unknown region has none. While a place box's list shows rows but not the place exactly once, the
driver's `pickPlace` reads it again (`PLACE_SETTLE_POLLS`), then types the place once more
(`PLACE_RETYPES`) before it stops as before; the pick helpers' own answer still decides, and `bad`
stops at once. Never widen a spelling to containment, a prefix, a place without its country or a
first row, and never retry more than that bound.

NS-601 (Paul, 2026-12-20): Greenhouse's emailed security code is entered by the gateway itself.
`formEmailCode` (`submit.ts`) opens a `submit` window through the `VerificationPort` after the
press is recorded and before the click, for Greenhouse's own mail domain, no link hosts, shorter
than `CODE_WAIT_MS`. The driver types a code only on the form's own page, still the page that was
pressed, showing exactly `greenhouse-code.ts`'s step with every box empty, and only one clean
8-character code; then it presses the same one Submit once more. Never press a third time, never
type a code anywhere else, never read mail for it any other way, and never put the code in a log,
span, event or error. Before that second press the driver makes the first press's own checks
again (a check or a form problem that appeared during the wait presses nothing), and from the
moment a code is held no picture or markup of that page is kept. A wait that ends without a code
closes its window (`VerificationPort.close`). The terminal's lines for it ("Greenhouse code
wait", "Greenhouse code step", the worker's "Verification mail watch") carry fixed words and
counts only; "Form stop" carries the driver's own error message cut to 120 characters, which may
name a form field but never a value. Change the step's shape only from a new reading of the page.
A question about the job's own country ("where this position is located") is never answered from
Paul's stored countries (`country-eligibility.ts`): it waits for him. A Greenhouse form's `country` and
`candidate-location` boxes are filled on every board (`greenhouseForm`), the city typed by its
name alone and picked by the whole approved place or one of its spellings; a box whose list never
opened is typed into again at most `COMBO_RETYPES` times.
Gmail's Authentication-Results header (`authenticatedDomains`, `packages/inbox`) may quote only
`smtp.mailfrom` (a plain address) and `header.b` (at most eight base64 characters): never widen
`QUOTABLE` to a `header.*` property that names a domain, or to any text with a space, ";" or a
parenthesis.

NS-562 (ADR-0094, accepted by Paul 2026-12-20): after a press the general filler's driver names the
site's answer as one fixed code (`SITE_ANSWERS`, `packages/domain`) through `siteAnswer()`, from
`leverSiteAnswer` and `ashbySiteAnswer` (`browser/site-answer.ts`) over the readings it already
takes (NS-553, NS-569, NS-575). The code stays out of `GenericPageState` and `verdictFor`:
`driveGeneric` puts it beside the trace on its handoff, and the gateway passes it to
`recordNeedsHuman` for the page only. Never let anything decide, retry or press on it, and never
widen it to a status number, URL or page text.

NS-602 item 1: once `liveVerification` has offered a check to Paul in the app (`offerVerification`
returned), it tells the binding's optional `onLive` the check's kind (`captcha` or `email_code`,
`PushLiveCheck`) through `announceLive`: never awaited, and a throw or rejection is dropped, so it
can't slow or stop the check. Never pass it the site, a puzzle, a code or a page, and never call it
before the offer is up or for a check that wasn't offered.
