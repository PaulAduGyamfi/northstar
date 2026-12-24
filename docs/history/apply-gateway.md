# History: packages/gateways: the Apply Gateway

Moved word for word from AGENTS.md by NS-471: what each ticket built, grouped by area.
 Every rule written here still applies; AGENTS.md summarises the main ones.
Where the two disagree, AGENTS.md and the code win.

- `packages/gateways/` (NS-120): the Apply Gateway, the only code that submits an application
  (ADR-0002). `submitApplication` checks the approval with the Gate at the moment it acts (no
  verified approval throws `NotApprovedError`), re-hashes the package and its files, claims the
  submission once in `packages/db` (`apply-write.ts`: idempotency key, requisition dedupe,
  one in progress per ATS, 90 s gap, 25 a day; since NS-389 the gap and the cap count only a
  claim that may press or did: in progress, a press row in append-only `apply_submission_press`
  (migration 0143, written by `recordSubmitPressed` through the required `recordSubmitPressed`
  port right before `fillAndSubmit`, never cleared), submitted or `outcome_unknown`; a stop
  before the press uses neither, a general filler run records one before its account pages too,
  and a press that can't be recorded presses nothing,
  `driver_error`), drives the form through a `FormDriver`, and
  stores proof (`submission_proof`, append-only). Since NS-358 a submission that stops after the
  browser opened keeps what the browser saw: each step's fixed code and the last page's screenshot,
  taken before the browser closes, stored after the ending in append-only `submission_diagnostic`
  (migration 0136, `recordDiagnostic`; best effort, the span says only whether it was kept), shown
  on the application's page as "What the browser saw" through the API's
  `GET /applications/diagnostic` (session only), linked from the "Finish it yourself" card.
  Anything it can't finish is `needs_human` with a reason code, never retried blindly: a repeated call finds a live claim `InProgress`,
  and only a claim older than 15 minutes becomes `needs_human` (`outcome_unknown`). The
  requisition is the posting id read from the apply URL. Since NS-143, `sweepStaleClaims`
  (`stale.ts`) closes such dead claims without waiting for a repeat call, through the same helper,
  so the ATS lane frees up; nothing schedules it until the worker exists. Since NS-177 the sweep
  also finishes the application move of a claim closed as `outcome_unknown` whose run crashed
  before moving it (`listHalfClosedClaims`), and a ledger row's application must belong to its
  candidate (a composite foreign key). Since NS-376 it also finishes the move of a run that
  recorded its ending (submitted with proof, or a stop after the browser opened) and crashed with
  its application still at `submitting` (`listHalfFinishedClaims`, with `submittedVia` from the
  decision; the run's own keys, so a made move replays, and an application that moved on is left
  alone). A proof write that throws no longer loses a real submission: `keepProof` tries the proof
  as captured, then with NULs (which Postgres refuses in text and jsonb) replaced by U+FFFD, then
  also without the screenshot (`northstar.apply.proof_kept` on the span). The pacing limits come
  only from `loadApplyLimits` (`packages/db`, `apply-config.ts`: `APPLY_DAILY_CAP`,
  `APPLY_MIN_GAP_SECONDS`, which may lower APPLY-007's 25 a day and 90 s but never raise them),
  passed to `dbPorts`. Greenhouse, Lever, Ashby and (NS-173)
  SmartRecruiters adapters map the package onto the form and recognize the confirmation page
  (hand-written markers until NS-142 records real pages). Since NS-142 slice 2 the Greenhouse
  and Lever adapters' field names are checked against recorded form structures
  (`src/apply/test/recorded.ts`: structure only, all content synthetic; `recorded.test.ts`).
  Greenhouse's current board has ids and no names, react-select dropdowns, and a `method="get"` form that its own
  script sends; Lever's
  only `type="submit"` is a hidden hCaptcha button. Since NS-255 the driver refuses both (below). Since NS-142
  slice 3 the SmartRecruiters posting page is recorded too: it has no form (its one-click apply flow
  answered headless Chromium with a bot check, which nothing went past), and a test pins that the
  driver finds no form there, so it hands off; its names stay hand-written. Ashby's application
  page is recorded too (rendered once; its two read-only GraphQL queries were the one exception to
  GET only): it has no form element, so the driver hands off there as well; name and email match by
  name and the resume input only by id (`_systemfield_resume`); phone is the board's own question,
  not a system field, so neither the adapter nor the extension fills `_systemfield_phone` any more. All confirmation markers stay hand-written
  (recording one needs a submission). Since NS-387 Greenhouse's needs the `/confirmation` path and
  the visible words, as SmartRecruiters' does, so Greenhouse's marker never takes a phrase in a
  script or a job description for a confirmation (Lever's still matches on less: it can't submit
  yet). Since NS-401 slice 3 Ashby's words come from a real confirmation page and count only on a
  posting's `/application` path. Since NS-395 every marker reads the words the browser showed, never the
  saved HTML: the driver's page after submit carries `visibleText` (`document.body.innerText`, read
  by `readShownWords` and checked by `shownWords`: no string is no words, at most 200,000
  characters), and `isConfirmation` reads it through `shownText`. `innerText` already leaves out
  scripts, styles, templates, comments and text CSS doesn't render (`display: none`, `hidden`;
  text merely made invisible, such as `opacity: 0`, still counts), which no HTML scanner could tell for
  sure (a page script can write raw text into the DOM), so NS-387's `pageText` is gone; a
  real-Chromium test holds its cases and the script-written ones. The proof still keeps the HTML. Since NS-373 two more read-only recordings of a public Ashby
  page (Paul, 2026-12-10; `specs/NS-373/`) show its fields in `.ashby-application-form-container`,
  and slice 2a reads them: `collectAshbyPage` (`src/apply/browser/ashby-collect.ts`, self-contained
  in the page) answers in the general reader's raw shape, leaving out the resume autofill uploader
  and the voluntary survey, and counts any control it can't place (a hidden field, an unknown shape,
  a title naming another control) as unreachable. `checkAshbyCollected` checks Ashby's own facts
  (no `<form>`, one container, one submit) and then `checkGenericCollected`, which takes a
  `combobox` (the location box, locator `path:_systemfield_location`) only when its caller names
  the kind (`extraKinds`); the general reader never does. Required marks (a generated
  `_required_…` class) count only when the name field's title carries one; otherwise every
  question is required. Since slice 2b the general driver (`createGenericDriver`) fills it on
  `jobs.ashbyhq.com`: it reads with `collectAshbyPage`, finds each field page-wide (one match),
  answers a Yes/No by pressing its button and a fieldset through `ashbyChoose`, reads every value
  back with `ashbyValueOf` (`src/apply/browser/ashby-fill.ts`: only inside the application
  container, never the survey; a Yes/No by which button is `aria-pressed`), and presses Ashby's
  one submit button (`ashby-application-form-submit-button`). Since NS-401 it also fills the
  location box: a combobox with no options (`isLookupBox`, `packages/domain`) takes only Paul's
  `current_location` setting, as text with no option (`LOOKUP_KEY`, held by `mapProblems` and
  `checkFieldMap`; "Location" and "Current location" are now that question's wordings), and the
  driver types it, waits for the site's own suggestions in the list the box names, and presses
  with a real pointer the one row whose shown words equal it, spacing and case aside
  (`ashbyPickPlace`): never containment, the highlighted row or Enter. The pick counts only once
  the box keeps the place with its list closed (`ashbyPlaceSettled`). No single match, or a pick
  that doesn't take, presses nothing. Paul's place is his setting in Account → Your details → "Answers for application
  forms", never in code.
  The read before approval and the submission on that host also ask `adapter:ashby`
  (`genericExtraSwitches`, `guard.ts`). Since NS-401 slice 2 Ashby jobs go there: a job whose
  every ATS source is Ashby and names one and the same application page is `generic`
  (`ashbyApplyUrlOf`, `ashbyPageOf` in `packages/domain`:
  `https://jobs.ashbyhq.com/<org>/<posting id>/application`, built only from an Ashby source whose
  own URL names that posting on Ashby's host; two pages, as when dedupe merged another company's
  copy, or a source it can't read as a posting, give none), the producer reads and maps that page,
  and the Gate takes exactly that page and no other on Ashby's shared host. Ashby's one "Name" box
  takes a new contact key, `fullName` (`CONTACT_KEY_FIELDS`, `contactValue`: Paul's stored first
  and last name joined, never stored itself; labels "Name" and "Full name", never "Preferred
  name"). A full name never makes a map application-shaped: Ashby's page counts by its resume box. The package schema and its hash
  are in `packages/domain` (`apply-package.ts`). Its tests run on fakes and, through `dbPorts`,
  on the real write paths: `@northstar/db/testing` exports `createTestDb` and friends for that.
  Since NS-142 (slice 1, ADR-0028, Accepted) also the browser driver, `src/apply/browser/`:
  - `launchFormDriver({ hosts, executablePath? })` starts headless Chromium through
    `playwright-core` (ADR-0028 chose 1.63.0; 1.65.1 since Dependabot's #959; it downloads no
    browser) in a fresh context: no downloads, no service workers, no stealth.
  - `createPlaywrightDriver` implements `FormDriver` and reads the page's largest form with
    `collectPage`, a self-contained in-page function.
  - It reports a visible CAPTCHA, sign-in, one-time code or account wall as a challenge
    (`challengeOf`; invisible reCAPTCHA isn't one). Since #794 item 6 DataDome's bot check (a
    frame from `captcha-delivery.com` or a subdomain, by its parsed host, as SmartRecruiters'
    one-click flow showed) is a `captcha` too, for both drivers and the read before approval; its
    script alone, which ordinary protected pages load, never is.
  - It fills by field name, picks options by label, and refuses unknown, hidden or out-of-option
    values. It presses the form's one submit button or refuses to guess.
  - It refuses an off-host apply URL, aborts main-frame navigation off the adapter's hosts, and
    refuses any page that ends up off them (server redirects included).
  - It checks what the page reports (`checkCollected`), and after `close()` it takes no further
    browser action.
  - Since NS-255 it refuses, never handles, the form shapes the recordings showed: `collectPage`
    also reports per form its name-less answerable fields, comboboxes (`role="combobox"`) and
    submit candidates (hidden, or tied to a CAPTCHA), and `formProblem` turns a form with
    `unnamed_fields`, `combobox`, `no_submit` (a `type="button"`-only form), `several_submits`,
    `hidden_submit` or `captcha_submit` into no form at `open`. So the gateway hands off with
    `form_changed` before anything is typed or pressed; the code goes on the `apply.submit` span
    (`northstar.apply.form_problem`). Since NS-256 `fillAndSubmit` also reads the form again just
    before the click: a challenge that now shows comes back as a challenge (Paul's handoff), and a
    page off the hosts, a changed form count or a `formProblem` throws (a `driver_error`
    handoff); nothing is pressed either way. An `h-captcha` widget was a CAPTCHA even when marked
    invisible until NS-467, which reads it as one only when one of its frames is shown or it has none. No new reason code: that
    needs a migration.
  - Since NS-316 (slice 2) it fills Greenhouse's current board:
    - A control with no name is found by its id (`FormField.by: "id"`) with an escaped `[id="…"]`
      selector inside its form, which must match exactly one element. An id that isn't one
      control's alone refuses the form (`ambiguous_ids`). A radio or checkbox is never found by id.
    - A react-select combobox (`type: "combobox"`) gets the approved label typed. Then the one
      `role="option"` in the `role="listbox"` its `aria-controls` names, whose text is exactly that
      label, is clicked (`pickComboOption`). The driver checks the combobox shows it
      (`comboShows`), and checks again just before the click. No match, two matches, a list that
      never shows options, or several values is a `DriverError`.
    - react-select's required stand-in input is not a name-less field when it has no name, id or
      type, is marked `tabindex="-1"` or `aria-hidden="true"`, and follows a required combobox with
      only `type="button"` buttons between them (one per combobox). The 2026-11-27 recording kept
      neither mark, so that form as kept is still refused. The 2026-12-02 recording
      (`greenhouseBoard2026`, server-rendered, no dropdown opened) kept both marks and opens as a
      form.
    - A combobox that isn't an input still refuses (`combobox`). The clicked option must be a plain
      `div`, `li` or `span` with no `form` attribute and no button, link, label or control above it,
      in a list whose id is one element's alone in the page.
    - A submit button with `formmethod`, `formaction`, `formtarget` or `formenctype` refuses the
      form (`submit_overrides`).
    - From the click on, a `method="get"` form's native submit (a main-frame navigation with a query
      string) is aborted, so only the page's own script sends it.

  Its tests use a fake page and a stand-in DOM, with no browser. Its challenge markers are
  hand-written; `recordedPage` runs its in-page reader on the recorded Lever form (NS-142 slice 2).
  Since NS-251 also `launch-real.test.ts`, on real headless Chromium (found as the beta test finds
  it; in CI a missing browser fails it): synthetic pages through `context.route`, the browser's
  proxy a closed loopback port, so nothing reaches the network. It shows an off-host apply URL is
  refused before any request, a page script's off-host navigation is aborted, and a server
  redirect's landing page on another site is refused by the driver's page-URL check.
  Since NS-225 the gateway's `openDriver` port takes the adapter's hosts, and
  `deferredFormDriver` (`browser/deferred.ts`) launches the browser only on the form's first open
  (after `close()` it launches nothing and takes no further action). The worker's browser pool
  binds it, off unless sending applications is on (Paul's setting in the app since NS-319 slice 2,
  else `WORKER_APPLY_BROWSER=on`).
  Since NS-211 a Gate `ContentChanged` (the package changed after approval) also withdraws that
  approval (`requestOfDecision`, then `withdrawApproval` by `gateway` with the new package hash),
  then still throws `NotApprovedError("ContentChanged")`, so the subject can be requested again.
  The gateway's own `FileChanged` withdraws nothing, and no ledger row is written: the visible
  item is the `approval.withdrawn` feed line; a refused withdrawal is on the span. Since NS-234 a
  withdrawal refused because the approval's undo window is still open also sets
  `NotApprovedError.retryAt` to the window's end, and the worker's activity turns it into a dated
  `UndoWindowOpen` wait, so the next call after the window withdraws it.
  Since NS-121 a challenge (`captcha`, `login`, `mfa`, `account`) also opens a human handoff:
  `recordNeedsHuman` stores `apply_handoff` (the apply URL, https only) in the same transaction,
  `listOpenHandoffs` and `resolveHandoff` (`handoff-write.ts`, append-only) serve the API's
  `GET /handoffs` and `POST /handoffs/resolve`, and Activity shows a "Finish it yourself" card. Paul's
  "I submitted it" moves the application `needs_human` → `submitted` once
  (`application:<id>:handoff:<handoffId>:submitted`).
  Since NS-361 a handoff also opens for `unmapped_required` (`HANDOFF_REASONS`: the form asked for
  required fields the approved package didn't fill). The gateway passes the missing fields' names
  to `recordNeedsHuman`, and the `apply_submission.needs_human` event keeps them as
  `missingFields`: at most 20 names, never a value; a name with a control character is dropped.
  `readHandoffMissingFields` (`packages/db`, read-only) names each one by the job's newest stored
  form label and counts the rest. `GET /handoffs` gives such an item `missing` (labels through
  `postingText`, at most 10, then a count; a failed read just leaves it off). The card lists the
  questions and links to "Answers for application forms" (`MISSING_WORDS`,
  `apps/web/src/handoffs.ts`). It is pushed too since NS-383 slice 2 (below).
  Since NS-383 (slice 1) a handoff also opens for `form_changed`, `no_confirmation`,
  `driver_error` and `outcome_unknown`, so every stop that leaves an application at `needs_human`
  has a card with "I submitted it" (`status_conflict` doesn't: nothing was tried and the
  application never moved). With no apply URL from the caller (the stale-claim sweep's
  `outcome_unknown`), `openHandoff` reads it from the package the submission's own decision
  approved (`storedApplyUrl`). The card's Pre-fill and "check before you send it again" rules are
  unchanged: Pre-fill only where the form can't have gone out (since NS-411 on a general filler
  site too, never at an account step).
  Since slice 2 every handoff reason is pushed, not only the challenges: `PUSH_HANDOFF_REASONS`
  (`packages/domain`, the challenges plus `PUSH_ENDINGS`, held equal to `HANDOFF_REASONS` by a
  test) in the feed's own words, ending "check before you send it again" for the three stops where
  the form may have gone out (`PUSH_MAY_HAVE_GONE`), mirrored in `sw.js`. `readHandoffsToNotify`
  lists a stop that isn't a challenge only within `ENDING_PUSH_WINDOW_HOURS` (24) of opening, by
  the Gate's clock, so the cards already open when it shipped were never pushed. The claim, once
  per handoff, is unchanged.
  Since NS-192 (slice 1) the package itself is stored: `requestPackageApproval` files the Gate
  request and stores the package in append-only `application_package` (`packages/db`,
  `application-package-schema.ts`) in one transaction. Its foreign key pins the request's id,
  candidate, kind and content hash, and a replay stores nothing new.
  - `readHandoffPackage` (`application-package-read.ts`) gives one open handoff's approved package:
    apply URL, ATS, contact and fields, never files.
  - It checks, at the moment of the read, that the handoff is the candidate's and open, that the
    approval behind its submission still verifies (`verifyApproval`), and that the stored package
    hashes to the pinned content.
  - Otherwise it says why: `NotFound`, `Closed`, `NoPackage`, `NotApproved` or `Changed`.

  Since slice 2 (ADR-0029, Accepted, option 2) the API serves it (`apps/api/src/prefill.ts`):
  - `POST /handoffs/prefill-grant` (session only) checks that the read would serve the handoff,
    then issues a random grant for that one handoff. The grant is kept in memory as its SHA-256
    only (`createPrefillGrants`), single use, for 2 minutes, with at most 20 waiting.
  - `POST /handoffs/package` (`auth: "extension"`, 512-byte body) consumes the grant first: a
    missing, used, expired or other handoff's grant is `403 grant_invalid` with nothing read. Then
    it answers `readHandoffPackage`'s fields as they are now, or its refusal as a fixed code.

  A token alone reads nothing. Since slice 3 a served package first writes `handoff.prefilled`
  (`recordHandoffPrefill`, `handoff-write.ts`: ids, ATS and field count, by `user`, keyed per
  grant; its feed line is a fixed-word `reason`), and nothing is served if that write fails
  (`503 prefill_unrecorded`). The extension's plain fill logic is `apps/extension/src/prefill.ts`:
  `prefillPlan` (https on one of the ATS's own hosts, at the apply URL's host and path; the
  adapter's contact fields, mirrored from the gateway's adapters, then the package's own fields),
  `fillForm` (in-page: visible, enabled fields of those names only; never a file, hidden field or
  button; never clicks or submits) and `packageRequest` (30 s limit).
  Since slice 4 (ADR-0030, Accepted: a pasted one-time code, amending ADR-0029's deep link) Paul
  does it by hand: "Pre-fill" on the "Finish it yourself" card (`apps/web/app/prefill-code.tsx`)
  gets a grant and shows `<handoffId>.<grant>` (`prefillCode`) with a Copy button and a countdown,
  cleared at expiry, in component state only. He pastes it into the popup's "Fill this form" on the
  application's tab: `runPrefill` (`apps/extension/src/prefill-run.ts`) parses it
  (`parsePrefillCode`; a bad code sends nothing), reads the package, re-reads the active tab's URL,
  runs `prefillPlan`, and injects `fillForm` into that tab's main frame only, which re-checks the
  page's own host and path (`fillTarget`) before touching anything. The code is never stored.
  Manifest unchanged. Since slice 5 a parity test in `packages/gateways`
  (`apply/prefill-parity.test.ts`) checks the extension's exported `ADAPTERS` (hosts, contact and
  file fields) against the gateway's adapters, `fillForm` sets values through the prototype's
  setter (a safety net for a shadowed `value`; the isolated world already reaches the native one), and a thrown `handoff.prefilled` write puts its
  class name on the span (`northstar.prefill.record_error`, `errorClassOf`), never its message.
  Since NS-411 (ADR-0051, Proposed) a general filler handoff can be pre-filled too:
  - **The read.** `readHandoffFill` (`packages/db`) makes `readHandoffPackage`'s checks for a
    `generic_application_package` too, and answers the first-page values Paul approved by their
    page labels. Only text boxes, text areas, lists and radio groups; never a file, checkbox group,
    combobox or later-page value.
  - **Where.** `fillAt`: the apply host, plus the posting's path on Ashby's shared host
    (`handoffFillTarget`).
  - **The API.** `POST /handoffs/package` answers that as `fill: "by_label"`, after
    `handoff.prefilled` with ats `generic`.
  - **The extension.** It fills only a tab on exactly that host and path (`labelFillTarget`),
    through ADR-0048's `fillByLabel`.
  - **The card.** "Finish it yourself" offers Pre-fill on such a card, never at an account step.

  Each card also names its kind of stop with one next step (`kind`, `lead` in
  `apps/web/src/handoffs.ts`). The kinds are:
  - questions Northstar has no answer for;
  - a code or link sent by email;
  - a sign-in or account;
  - a check that you're a person;
  - the page changed or couldn't be read;
  - it may have been sent.

  An account step's `verify_email` now hands off as `mfa`.
  Since NS-420 (#1003, migration 0160) every card has one step that moves it forward
  (`cardActions`, `src/handoffs.ts`), and "Prepare it again" exists for a form's stop:
  - **The steps.** An account step has "My account is ready". Questions have "Answer it" (the
    application's answers page), a code stop before a press "I've verified it, try again", a
    sign-in or person check "Open the site" with Pre-fill, and a page that changed "Prepare it
    again". Each also has "I submitted it" and "I gave up". A stop that may have gone has "It went
    through" and "It didn't go through, prepare it again", which warns that being wrong sends a
    second application and asks once more first.
  - **The write.** `retryHandoff` (`packages/db`, `handoff-retry-write.ts`) closes a form handoff
    as `retry` (no press row) or `retry_not_sent` (a press, on Paul's own word), then moves the
    application `needs_human` → `queued` by `user` (reason code `handoff_retry`, keyed per handoff),
    which `transitionApplication` checks against the handoff its key names. The migration's trigger
    refuses `retry` after a press and either outcome at the account stage; its one-per-application
    trigger and `keyChain` release the stop as an account step's is. The stopped run's approval
    stays spent, so the next round waits for a new one, and no rule ever approves a round of an
    application Paul sent back (`sent_back_by_you`, `applicationSentBackByPaul`, checked again at
    commit for the built-in rule): he may have submitted on the site himself from the card.
  - **The API.** `POST /handoffs/retry` (session only, `{ handoffId, notSent }`; 409
    `account_stage`, `may_have_gone`, `already_resolved`, `not_needs_human`).
    `POST /handoffs/resolve` answers `409 already_resolved` for a handoff closed another way.
  - **The tests.** `handoff-recovery.test.ts` (`apps/web`) fails when a stop reason from the
    domain's list has no words or no step forward. Status's stuck work also gives each kind its own
    step (`FIXES`, `letterFix`, `src/dead-letters.ts`), and `dead-letter-fix.test.ts` fails when a
    kind in `DEAD_LETTER_KINDS` has no words or no step to a real page.

NS-493: the general driver's recheck after filling (`recheck_form`, and `recheck_destination`
before the press) compares with `sameFormAfterFill` (`packages/domain`), not the bare field-list
hash. Pages take `required` off a checkbox or radio group once a box is ticked (Lever's required
"Stay Connected" acknowledgement), which stopped every such form at `field_hash_changed`. Only a
group in the fill's own list, only required to not required, with nothing else about it changed;
any other change still presses nothing.

NS-494: Lever's "Current location" box is a place lookup that clears typed words on blur unless a
suggestion is picked, and writes the pick as Lever names it ("Austin, TX, USA") into the box and a
hidden `selectedLocation`. The general driver, on `jobs.lever.co`, types the approved place a key
at a time and clicks the one suggestion that is it (`lever-place.ts`, like Ashby's NS-401 picker),
then reads back that the pick took. Only the approved words or those words and a three-letter
country code count; no match or two matches stops before the press.

NS-495: Northstar's own hint asks for the current location as "City, State, Country", but Lever
names places by codes ("Springfield, OH, USA", or "Springfield, Ohio, OH, USA"), so NS-494's rule
stopped every such saved place at "no single match (none)". When no row has the saved words,
`leverPlaceForms` spells a "City, Region[, Country]" place (US states, DC, Puerto Rico, Canada's
provinces, by name or code) as Lever does, and the closest spelling a row has is picked; two rows
with that spelling still stop. The city must be equal and the country, if given, must be the
region's.

NS-496: a required "Which university…" dropdown of 3,302 schools on a Lever form was over the
general reader's 100-choice limit (300 for "Country"), so the whole form was refused. A `select`
may now hold up to 5,000 choices whatever its question (radio and checkbox groups stay at 100),
within the page's 20,000 total; the reader keeps 5,001 so a longer list is still too many. The
job's stored form keeps such a dropdown too, and a page the store refuses stops as `no_form`.

NS-497: the general filler refused every label with a "not" in it and hid it from Paul too, so
"Which university … if your school is not listed" and a consent question ending "will not impact
your candidacy" could be filled by nobody. The school question now takes the newest school in the
current resume (`education:school`, `packages/domain/src/school-question.ts`), matched to the one
option naming it, never "Other". Any other question with a "not" is asked of Paul on the
application page and filled only with his own `this_application` answer, never a setting or banked
one, and the drafter is never offered it. Its list of up to 100 choices reaches him whole or not
at all (ADR-0079). The Gate checks both again, and both always get his package review.

NS-521: Lever's receipt page (the posting's `/thanks`) says only "Application submitted!", so a sent
Lever application would end with no clear receipt. `isGenericConfirmation` takes those words on
`jobs.lever.co` only, under every existing rule; the page is public, so the form's POST must still
have gone out first. Never take the short words on another site. The page's cookie notice buttons
(`cc-btn`) no longer count as a submit button left over, on that host only.

NS-529: Lever's script sends the form only after its invisible check answers, but the driver read the
page right after the press and ended the run, which refuses a late send and shows "no clear receipt".
This was reproduced in a local Chromium, not seen live, so whether earlier stopped applications went
out is unknown. On hosted form sites the driver now watches after the press until the page moves on
(a refused send moves it too), a check shows or the step's time is spent. It never presses again.

NS-498: a "check all that apply" group on a general filler page could be answered by nobody, since
one answer picked one option. Paul now ticks the boxes on the application page. The answer is his
labels, one per line, bound to the whole list (`genericSelectionId`); the package carries their
places (`optionIndexes`), and the driver ticks exactly those, clears the rest and reads them back.
Groups of 2 to 50 clear, distinct labels qualify; only his own answer ever ticks several.

NS-520: the general filler's reader listed an optional field inside a hidden section (Lever's
disability signature), mapped its "Name" to the candidate's full name, and the browser waited its
whole limit to type there. `collectGenericPage` now leaves out an optional text or dropdown field
the page doesn't draw, by the browser's layout and never by an ancestor's `aria-hidden`. Required
fields, box groups and uploads are read as before. An answer that brings such a section up still
stops before the press: nobody approved its fields.

## NS-547: how long sending takes, by tier (VECTRA Phase 1 item 4)

Paul approved A1, B1 and the tier mapping on 2026-12-19. Production spans go nowhere yet (no tracer
provider; ADR-0008 is Proposed), so latency comes from the apply ledger: `apply_submission`'s
`started_at` and `finished_at`, both from the database clock. `readSubmissionDurations`
(`packages/db`) reads only `ats`, `status`, `reason` and the two times; `latencySummary`
(`packages/domain`) gives per tier and per site the count and, from `MIN_SAMPLE` sends, the median
and 90th percentile by nearest rank, split into submitted and stopped. Runs still going,
`outcome_unknown` rows (closed by the sweep, so their finish is the sweep's), `status_conflict` stops (before the browser) and a finish before
the start are left out; the last are counted. Tier 0 (`api`) has no path: every adapter drives a
browser. `apply.submit` now carries `northstar.apply.tier` (`compiled` or `fallback`), so once
spans are exported each span's duration is the per-tier latency. No Meter (OBV-004 stays its own
ticket), no dependency, no migration. Shown on the metrics page through `GET /pipeline/latency`.

## NS-599 a sturdier Ashby and Lever location pick

`placeSpellings` (`lever-place.ts`) gives the other spellings of the same "City, Region[, Country]"
place (US states, DC, Puerto Rico, Canadian provinces and territories): Lever's two first (NS-495),
then the region by name or code with the country by name or code, always with the country. Ashby's
pick, settled check and read-back before the press now take them too, as Lever's do. The driver's
`pickPlace` reads a list that shows rows but not the place exactly once again for about 2 s, then
types the place once more, before it stops at a handoff as before. The match rule is unchanged:
exactly one row with equal words, a plain row, and a pick that reads back.

## NS-605 an offline replay corpus of synthetic ATS shapes + a replay-coverage metric

VECTRA Phase 4 item 10 (child of #1388). Test infrastructure only, in
`packages/gateways/src/apply/test/`. `recorded.ts` now declares a `CORPUS` of the six synthetic
(`example.com`) shapes it already holds (`greenhouse`, `greenhouseBoard2026`, `lever`,
`smartrecruiters`, `ashby`, `ashby2026`), each with a stable id, its ATS and the deterministic
`ReplayVerdict` the readers give it. `replayVerdict`/`pageVerdict` run each shape through the
existing in-page readers only — `collectPage`/`pickForm`/`formProblem`/`challengeOf` — in the
driver's own `open()` precedence (challenge, then an openable form, then a refused form, else a
no-form handoff), with no browser and no network. The known verdicts: `greenhouse` →
`form_problem:unnamed_fields`, `greenhouseBoard2026` → `form_openable`, `lever` →
`challenge:captcha`, and `smartrecruiters`/`ashby`/`ashby2026` → `no_form`.
`replay-coverage.test.ts` asserts three things: each shape's verdict is its known value;
`corpusCoverage()` is exactly `{ exercised: 6, total: 6, missing: [] }` (100%, so an unregistered
shape or a drifted verdict fails by name); and `branchCoverage()` covers the enumerated universe of
reader verdict classes, checked against an independent literal (never the universe list itself) with
`uncovered` and `unexpected` both empty, so a dropped class or a verdict outside the universe (e.g. a
login challenge) fails rather than being quietly absorbed. The metric is test-only: no stored
artifact, DB row, span, event or funnel SLI (ADR-0078 freeze and ADR-0003 untouched). `get_method`
is not a verdict class — `formProblem` never returns it.
