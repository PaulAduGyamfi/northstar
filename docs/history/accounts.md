# History: Verification windows, job site accounts and the vault

Moved word for word from AGENTS.md by NS-471. This is what each ticket built, in the
order it was written. The rules agents follow are in AGENTS.md; where this file and
AGENTS.md disagree, AGENTS.md and the code win.

- Verification windows (NS-151, VER-001…006) in `packages/db` (`verification-schema.ts`,
  `verification-write.ts`, append-only): `verification_window`, one `verification_window_restart`
  and one `verification_window_close` per window, and `verification_used_message` (one window per
  Gmail id). `dbWindowStore(db, candidateId)` serves `createStoredCatcher`. Closes and the resend
  write `verification.verified`, `verification.needs_human` or `verification.resend` (window id,
  tenant, ATS, purpose and outcome only; feed "Verified email for Acme"). Never a code,
  link, subject, body or address.

- The tenant registry and consent policy (NS-124, ACC-001/006/008) in `packages/db`
  (`tenant-schema.ts`, `tenant-write.ts`, `consent-schema.ts`, `consent-write.ts`; append-only):
  - `employer_tenant`: one row per employer tenant (the vault's `<ats>:<tenant>` key, https URL,
    account email).
  - `tenant_account_status`: each account status change (`none`, `creating`, `verifying`,
    `active`, `locked`, `needs_human`; `nextAccountStatus` in `packages/domain`).
  - `beginAccountCreation` lets exactly one caller start an account per tenant (ACC-006).
  - Since NS-322 (slice 2a, ADR-0039) Paul's "I already have an account here" mark:
    `markAccountPaulOwned` registers the tenant under his own address (by `user`) and moves it
    `none` → `needs_human` with reason `paul_owned` (`PAUL_OWNED_REASON`, `packages/domain`).
    `moveAccount` allows that move only by `user` with that reason, refuses the reason on any
    other move, and refuses every later move
    to `none` for a tenant that ever carried it (`PaulOwned`), so no account starts beside his.
    Since slice 5 its one caller is Account → How Northstar works → Job site accounts (below); a boundary test
    (`paul-owned-boundary.test.ts`) fails on any other file naming it or the reason.
  - Since NS-322 slice 2b a generic package may carry an `account` part (`PackageAccount`,
    `packages/domain`: tenant key, `create` or `sign_in`, the account email, a notice hash),
    covered by its hash. `requestGenericPackageApproval` checks it with `deriveAccount` inside the
    filing transaction, under the tenant's row lock: the stored status decides the mode (`active`
    signs in; `none`, `creating` and `verifying` create; `needs_human` and `locked` are refused).
    It also refuses a tenant on another host than the apply URL, any tenant Paul ever marked his
    own, and, until notices are checked, a pinned notice under `auto` or on a sign-in and any
    `create` under `ask_per_tenant`. The facts gain `newAccount`, which fails every policy
    (`new_account`). Since NS-322's producer slice the general filler's producer sets it
    (`accountPartFor`, `packages/pipeline`, `generic-account.ts`): for an apply page on a job site
    `accountTenantOf` names (Workday), it registers the tenant under its own tagged address
    (`assignTag` for the tenant) before the page is read, gives the mode its stored status implies,
    and stops with `account_needs_you` (unopened) on Paul's own account, a tenant at `needs_human`
    or `locked`, or a sign-up under "ask per site". The queue leaves such jobs out
    (`queueMayOpen`, `ACCOUNT_WALL_FORMS_READY = false`) until Workday's pages after sign-in are
    recorded, and Paul's own prepare of one stops with `account_wall_not_ready` before anything is
    registered or opened. A tenant registered on another Workday host stops with
    `account_needs_you` (`readAccountTenant` gives `tenantUrl`).
  - Since NS-322 slice 2c (migration 0128) `tenant_account_status.claim_id` records the
    submission claim on `none` → `creating` (the candidate's own claim by a composite foreign key; a
    CHECK keeps it to that move; `beginAccountCreation`'s optional `claimId`), the `account_create`
    kill switch exists ("Creating accounts on job sites", on the not-built lists until the Workday
    flow uses it), and a `BEFORE INSERT` trigger (`tenant_account_status_guard`) locks the tenant's
    row and refuses a move from a status that isn't current, a move `nextAccountStatus` doesn't
    allow, an agent taking an account out of `needs_human`, a `paul_owned` row other than Paul's own
    mark, and any move to `none` on a tenant that ever carried `paul_owned`.
  - The consent policy (`auto` by default, or `ask_per_tenant`; `decideConsent` always declines
    marketing) and `consent_record`, every accepted notice with its text and SHA-256.
  - The API's `GET /accounts` lists tenants and statuses, never the email or URL.
  - Since NS-198 also Account → How Northstar works → Job site accounts in the app (`/settings/accounts`, linked from `/settings`):
    each tenant's status in words, the consent policy (`GET`/`POST /settings/consent-policy`,
    session only, Paul's change), and the accepted notices (`GET /accounts/consents`, never the
    text; `GET /accounts/consents/text` gives one notice's text on request). `listConsentRecords`
    and `readConsentText` in `packages/db` read them.
    Since NS-303 the page is titled "Job site accounts" and its words are everyday ones (no
    "tenant", "consent" or "ATS" on screen; a test holds it); `/settings` groups its pages under
    "Your details" and "How Northstar works" (`src/settings-index.ts`), and Account → How Northstar works → Fresh-job alerts reads
    "Fresh-job alerts" (clock times as "10 PM", "You chose this" or "Northstar's starting setting").
    Since NS-322 slice 5 "Accounts you already have" there: Paul pastes a link to a Workday site
    where he has his own account, and the API's `POST /accounts/mine` (session only) reads its
    tenant with `accountTenantOf` (`packages/domain`: `workday:<tenant>` from
    `<tenant>.wd<N>.myworkdayjobs.com`, any data centre or site; the root URL only; never fetched)
    and calls `markAccountPaulOwned` under his stored contact address (a tenant registered earlier
    under another address is marked all the same; its stored address never changes). Answers:
    `marked`, `already_marked`, `400 not_an_account_site`, `409 no_contact` or `already_started`,
    `503 unavailable`. `GET /accounts` gives each tenant `paulOwned` (`listTenants`), and the page reads
    it "Your own account. Northstar won't make one here." with no Reveal password. Since #794's
    click-through `GET /accounts` also gives `hasPassword` (`hasTenantSecret`, a yes or no; a
    failed check reads as yes), and Reveal password shows only where it is true.
  - Since NS-391 (#817, slice 2) also Oracle Recruiting Cloud sites: `oracleTenantOf`
    (`packages/domain`, `oracle-tenant.ts`, plain code, never fetched) reads
    `<tenant>.fa.[<region>.]oraclecloud.com` links on `/hcmUI/CandidateExperience/<locale>/sites/<site>/`
    as `oracle:<tenant>` with the site's root, and `termsFor` names those hosts `oracle`
    (`public-feed`, a careers page read at Paul's request; `companySiteTerms` refuses them as a
    job site). American Express's English CX_1 link maps only to its verified Oracle tenant.
    The public detail reader pins the tenant, site and requisition for that board and
    JPMorgan Chase CX_1001. Since NS-465 it reads any other Oracle site's posting too, with no
    company (that data names no employer): a draft Paul names, or the draft-completion pass fills
    from a name the posting's text states; never a guessed employer.
    Check for one open posting and refuse redirects. Two mirrored
    Apply buttons may represent one Oracle action only if their bindings agree.
    `oracle` is not a deterministic adapter, so it reads as `generic` and
    no policy approves it. Slice 1 recorded the posting and the email page, structure only
    (`specs/NS-391/recorded-oracle.md`: Knockout `data-bind` markers, a honeypot never to fill, a
    required terms box whose notice opens in an `oj-dialog`); the code step and the form pages
    behind Next wait on Paul, since pressing Next sends a real code email.
    Since slice 3a the browser side can read the recorded views, with no caller yet
    (`packages/gateways`, `src/apply/browser/oracle-collect.ts`, `oracle-pick.ts`):
    `collectOracleView` (self-contained in the page) and `checkOracleView` say which view the page
    is (`email`, `code`, or a `section`, `last` when it shows Submit) and refuse anything the
    recording doesn't show: a shown honeypot in any form, a block or control it can't place, a
    required control the page hides, a control drawn but marked hidden, a field with two labels or
    a hidden one, the code step without exactly 6 boxes and one Verify. Words are read with
    `innerText` within a size budget. A section's fields are found by `name` (the phone input by
    `phone`), the title pills and the employer's Yes/No questions as choices, Address Line 1 as
    `suggest` (typed, its off-site suggestions left alone), never the profile import or the
    disabled email. `oracleChooseRow` clicks the one shown `role="row"` of a `cx-select-input`'s
    own list whose whole words are exactly the value, never one cell, never by containment and
    never a row holding a control. Slices 3b–3d (the email and code steps, the sections, the
    wiring) and Paul's decisions for them are in `specs/NS-391/spec.md`.
    Since slice 3b the sign-in steps exist, with no caller yet (`packages/gateways`,
    `src/apply/accounts/oracle-run.ts`, `oracle-site.ts`): Oracle has no password, the emailed
    code is the sign-in. `runOracleSignIn` asks the registry first (a site not registered, Paul's
    own, under another address, needing him or locked is never touched), checks the page is the
    email view, takes the company's
    own mail domains Paul entered as the code's senders (none: nothing typed,
    `no_sender_domain`), reads the terms notice as shown, decides it by Paul's consent policy and
    keeps it with `recordConsent` before the box is ticked (under "ask me per site" it stops), opens
    the `VerificationPort` window (`sign_in`, no link hosts) before Next sends the email, and types
    only a code; a link, no email (no resend is recorded) or anything unread is Paul's.
    `createOracleSite` acts only on views `checkOracleView` recognized, each target one match,
    reads the email, box and honeypot back before pressing Next with Enter (the cookie banner can
    cover a click), closes the notice without its "Agree", and types exactly six digits. Its
    `apply.oracle_step` span holds the step, outcome and reason only; a step that throws is
    rethrown as `OracleStepFailed` with its class only (Playwright quotes typed values). The notice
    is read only while its dialog shows it, the same on two reads, and the terms link only when it
    is `href="#"` with no target and the box stays unticked.
    Since slice 3c the sections after the sign-in can be filled, with no caller yet
    (`apply/browser/oracle-plan.ts`, `apply/accounts/oracle-sections.ts`): `planOracleSection`
    gives each recorded field a value only from the approved package's `laterPageValues`, within
    each value's `maxUses` across the run. The name boxes and the nameless phone box take Paul's
    contact details, the e-signature's name box only the package's signature, and an employer
    Yes/No question only the setting its words ask for (`KeyForQuestion`, a port the worker binds to
    the pipeline's factual-question rule), and only an exact Yes or No. A value longer than its box
    is never cut. A required field nothing fills stops the run before Submit
    (`unmapped_required`, locators only), the draft left on the site. So does anything the site
    already holds that Paul never approved (`unapproved_on_site`): an optional answer it kept
    (the reader's `filled`); since slice 4c tile blocks of items Paul saved from an earlier
    application (`savedItems`) pass untouched. `fillOracleSections` walks at
    most 8 sections over `createOracleSite`'s `section`, `fill` and `next`: each value typed or
    picked by its shown label is read back, the section is read again right before Next (pressed
    with Enter), and a Next that leaves the same section is unknown. Submit is never pressed there:
    3d presses it under the gateway's claim.
    Since slice 4a an Oracle job's package exists, with no caller yet (4b routes the job to it):
    nothing on the site is read before approval, since pressing the email step's Next sends a real
    email. It is a `GenericApplicationPackage` with an optional `oracle` part (`tenantKey` and the
    e-signature's name; `packages/domain`, `OraclePart`): the first page is the recorded email step
    (`oracleEmailPage`, `ORACLE_EMAIL_LOCATOR`), and `laterPageValues` hold what the sections may
    take (`oracleShapeProblems`: first name, last name and the resume at least, never Paul's full
    name, which only the part's signature types, and only `ORACLE_SECTION_SETTINGS`).
    `buildOraclePackage` and `prepareOraclePackage` (`packages/pipeline`, `oracle.ts`,
    `prepare-oracle.ts`) build it from Paul's stored contact and the job's tailored PDF only: the
    settings section 3 asks need his tick in To approve (NS-162 slice 3's `tickGenericLaterValues`).
    They file it through `requestGenericPackageApproval`,
    which makes the tenant (`oracleTenantOf` of the apply URL) and the signature (his stored name)
    itself, re-checks every setting with `oracleSettingAllowed` ("worked here before" for the job's
    own company only) and refuses an Oracle site's package without the part. No policy approves
    it; Paul approves it on its own card. `submitGeneric` refuses one, or any package whose apply URL
    `oracleTenantOf` reads, right after the Gate (`OracleNotBuilt`, a letter the worker names)
    while its steps aren't bound.
    Since slice 3d-1 the Apply Gateway drives one when the optional `oracleSteps` port is bound
    (the worker's binding is 3d-2): after the Gate, the resume, the posting, the `auto_apply`,
    `adapter:generic` and `adapter:oracle` switches (`genericExtraSwitches` names `oracle` for an
    `isOracleHost` host) and the host's breaker, one claim and the press record (the email step's
    Next acts on the employer's site), `driveOracle` (`apply/oracle-drive.ts`) opens the
    driver's `oracleSite` (the apply URL loaded through `open`'s checks, only for the package's own
    tenant; `deferredGenericDriver` passes it on), runs `runOracleSignIn` over the port's `signIn`
    reads (which register the tenant under the package's email first) and `fillOracleSections`
    with its `keyForQuestion`, then presses Submit once (`createOracleSite`'s `submit`: the last
    section read again, every planned value and the empty honeypot checked first). Every ending is
    Paul's handoff at the `form` stage: a sign-in stop is `account` (or its challenge), a required
    field nothing fills `unmapped_required` with the locators, what the site kept or a page it
    doesn't know `form_changed`, a thrown step `driver_error`, and a pressed Submit
    `no_confirmation` (no confirmation is recognized yet). No step starts once the run's budget
    (`GENERIC_RUN_BUDGET_MS` from the claim) is spent; a challenge shown after Submit still counts
    as pressed; the site's breaker hears a served page as working and its own timeout as a
    failure; and each stop keeps what the browser saw (NS-358). An Oracle site's apply URL with no
    `oracle` part is refused too.
    Since slice 3d-2 the worker binds the port (`oracleStepsPorts`, `wiring.ts`), only while the
    stored Google reads are set up, through `dbOracleSteps` (`packages/gateways`,
    `accounts/oracle-ports.ts`): the tenant registered under the package's email
    (`registerTenant`, a site's first address kept), read back with `readAccountTenant`, the
    application's own company domains as the code's senders (`readLinkCandidates`), Paul's consent
    policy and `recordConsent`, and the verification port the account steps share
    (`verificationPortFor`), whose wait the gateway caps to the run's time left (`capped`). Its
    `keyForQuestion` answers nothing until the pipeline's question rule is bound (slice 4b), so a
    required employer question stops before Submit.
    Since slice 4b-1 To approve words the e-signature (`readGenericPackageView`'s `oracle`,
    `signatureLines` in `apps/web/src/generic-package.ts`: the name Northstar signs with, or that
    it stops before that page), the tick list for an Oracle package offers only
    `oracleSettingAllowed` settings and no banked answer, and `keyForOracleQuestion`
    (`packages/pipeline`) is the `KeyForQuestion` rule 3d binds: the general filler's own reading
    of a setting's label, a plain Yes or No, and only an `oracleSettingAllowed` setting.
    Since slice 4b-2 Oracle jobs are routed: a job with
    no ATS source and an Oracle posting is `preparableKind` `oracle` (`oracleApplyUrlOf`, moved to
    `packages/domain`; never the general filler's page), `preparePackage` answers `oracle`, and
    `prepareApplication` (`packages/pipeline`), which the worker binds as its package step, hands
    it to `prepareOraclePackage` on the `pipeline` pool, opening nothing. A new value key,
    `{ source: "address", field }` (a `POSTAL_ADDRESS_FIELDS` part), lists Paul's stored address
    (`readPackageInputs`' `address`, from `profile_address`): the producer lists each part he gave
    and stops at `no_address` without one, the Gate takes a part only on an Oracle site's package
    and only exactly the stored value, no tick needed, and To approve names each part ("your
    street address"), never its value. The worker binds `oracleQuestionRule` (`packages/pipeline`:
    `keyForOracleQuestion` over Paul's settings and the job's company, read when the run starts)
    as `oracleStepsPorts`' `keyForQuestion`. To approve also says the run ends with a check of the
    site, since no Oracle confirmation is recorded yet.
    Since slice 4c the run fills the whole recorded form, and the hold is lifted: the daily queue
    takes Oracle jobs and `missingPackages` treats their packages like any other generic one.
    Since NS-423 the worker's queue takes them only while the stored Google reads are set up
    (`oracleWaitsForReads`, `packages/pipeline`, bound by `starterMayOpen`, `wiring.ts`): without
    them the code sign-in can't run, so the job would use a day's slot and Paul's approval and then
    never go out. Jobs says so (`GET /jobs`' `notQueued: "needs_google"`, the API's `needsGoogle`
    port over the same rule; `NEEDS_GOOGLE`, `apps/web/src/jobs.ts`).
    `planOracleSection` gives the address comboboxes (country, ZIP, city, state, county) a
    `choose` action from the approved address parts, which `createOracleSite` types and then
    picks the one row whose whole words equal the value (`oracleChooseRow`, polled while the
    site's own list loads; never a box that already shows it), read back with `oracleComboOf`.
    Address Line 1 and 2 are typed. The phone's country code row comes from the phone's leading
    `+`, else a fixed table (`phoneCodeRow`; the United States is `+1`), and the phone is read
    back by its digits (`shownHolds`: digits equal in order, only `[0-9 +().-]` shown).
    "Preferred Full Name" takes the part's signature by its whole label only, empty when there is
    none. A section is read again after a fill and re-planned while its fields change (the country
    shows the state box), at most `MAX_SECTION_PASSES` (3). Since the first-run pass (2026-12-10)
    a list that shows no exact row for the shorter text gets the whole value typed once more, a
    list that shows no row at all is opened once with its own toggle button (`oracleRowsShown`),
    and the toggle and the Yes/No labels are pressed in the page (`tapInPage`), so the cookie
    banner can't take the press; the runbook's Oracle section lists what a first real run may
    still hit (the code email's sender, the resume, Education, kept answers). Items Paul saved on the site from an
    earlier application pass untouched (his "yes" of 2026-12-10), while an optional answer the site
    kept that he never approved still stops the run.
    `apps/worker/src/oracle-e2e.test.ts` drives an approved package that way in a real
    Chromium. Its site is a synthetic flow with the recording's structure
    (`apps/worker/src/test/oracle-site.ts`): the cookie banner, the email and code steps, the
    full recorded section 1 (address boxes, phone code, "Preferred Full Name", a phone box that
    reformats), tiles, an employer question and the e-signature. It is served through a browser
    route that aborts every other host, behind the real checking proxy refusing every lookup and
    dial. Only the emailed code is a fake, and `keyForQuestion` is the worker's own
    `oracleQuestionRule`. Each walk's sections outcome is read from its span.
    - A walk presses Submit once and ends as `no_confirmation`, with every value sent as approved.
    - A repeat presses nothing.
    - Saved tiles pass untouched, and a question Paul's ticked setting answers goes through.
    - An unticked one stops before Submit as `unmapped_required`.

  Since NS-322 slice 2d Workday's account pages are recorded and recognized (no caller yet):
  `accounts/workday.ts` (`packages/gateways`) holds `WORKDAY_MARKERS` (Workday's own
  `data-automation-id`s, from one public career site Paul approved recording on 2026-12-04, GET
  only, structure only: `specs/NS-322/recorded-workday.md`), `collectWorkdayView` (self-contained in
  the page: the one `role="dialog"`'s elements as plain descriptors, null without exactly one
  dialog, plus page-wide counts of the markers a step acts on and the dialog's CAPTCHA slot) and
  `checkWorkdayView` (the sign-in, forgot-password or create-account view's own fields, each once
  in the dialog and in the page and of its type, one shown `click_filter` press target, the view's
  own hidden submit and no other's, on sign-up the one unticked agreement box and the notice found
  by its place; a challenge, or any other control to fill or tick, native or script-built, refuses;
  the robots-only `beecatcher` field is never a field). Paul allowed ticking that one agreement
  box, which the site doesn't mark required, only after its notice is decided and recorded
  (2026-12-09); every other optional box stays unticked. The recorded views are synthetic
  fixtures (`accounts/test/workday-recorded.ts`). No account creation or sign-in runs yet: the
  run's account steps (slice 3) press and type.
  Since slice 3a the account-step engine exists, as plain code over ports with no caller
  (`accounts/run.ts`, `runAccountSteps`, ADR-0039 item 3). It answers `ready`, `wait`,
  `held_back` or `needs_human` with a reason code:
  - **Registry first:** a missing tenant, another email, Paul's own mark, or `needs_human` or
    `locked` stops before anything is typed. A `sign_in` package goes on only for an `active`
    tenant, and never creates or resets.
  - **Create:** only while `account_create` is on and fewer than `MAX_NEW_TENANTS_PER_DAY` (3)
    started today, through `beginAccountCreation` with the run's claim. The new password is
    sealed before the sign-up page is filled. Each notice is decided by `decideConsent` under
    Paul's policy (under "ask per site" only the notice whose SHA-256 the package pinned) and kept
    by `recordConsent` before its box is ticked; marketing, unclassified and optional boxes stay
    unticked, except one the platform allows. The verification window opens before the sign-up is
    sent. A sign-up that stops before its email check moves the tenant to `needs_human`, so no
    later run takes it for a crashed run's account.
  - **Another run's account:** a live claim waits; a crashed run's sealed password signs in,
    never creating again; one with no password continues only under its own claim.
  - **Sign-in problems:** a wrong password resets once in a `create` run, the new password sealed
    after the email came and before it is typed. Failing again, or a lock, goes to Paul.
  - **Verification:** with no known sender domain (Workday's aren't recorded yet) or no reads,
    verification is a handoff (`verify_email`).
  - **Spans:** `apply.account_step` holds the step, outcome and reason only.

  Since slice 3b the Workday side of it exists (`accounts/workday-site.ts`, `createWorkdaySite`,
  no caller). It reaches each view through the recorded openers only (never a third-party
  sign-in) and acts only on a view `checkWorkdayView` recognized, on the tenant's exact host:
  - each target is exactly one match by the browser's own count;
  - each typed value is read back, and the view is read again before the press;
  - the terms box is ticked only when the engine kept its notice, and the notice is the dialog's
    own words at the answered place.

  What Workday shows after a press isn't recorded yet, so every press answers `unknown` and the
  engine hands it to Paul. Finishing a reset, typing a code and resending act on nothing, and no
  sender domains are named. Recording those pages needs Paul (spec open question 4).
  Since slice 3c the vault opens a password for an account step only through the run itself:
  `openAccountSecret` (`packages/db`, `vault-write.ts`; `useAccountPassword` in the gateway) takes
  the run's claim id, never a decision id, and opens only while the claim is live (in progress,
  younger than 15 minutes, held for share), its decision is a live approval, and that decision's
  stored generic package is for the claim's application and names this tenant; the access is
  recorded under that decision, to sign in only. `beginAccountCreation` counts today's starts under
  a per-candidate lock and refuses past `MAX_NEW_TENANTS_PER_DAY` (3, `DailyLimit`), so two runs
  can't both take the last one (the lock is reasoned about; PGlite can't race it). The limit lives
  in `packages/domain`.
  Since slice 3d-1 the engine's ports are bound to the real write paths: `dbAccountPorts`
  (`accounts/ports.ts`; the site and the verification wait stay the caller's; sealing through the
  run-bound `storeAccountSecret`, as the opening is) over
  `readAccountTenant`, `countAccountsStartedToday` and `hasTenantSecret` (`packages/db`, read-only;
  a yes or no, never a byte). Since slice 3d-2a `submitGeneric` runs them when its optional
  `accountSteps` port is bound (unbound, it still refuses, `AccountStepNotBuilt`). Before the claim,
  `accountPrecheck` (`accounts/precheck.ts`) answers another run's live start as `InProgress` and a
  paused `account_create` or a used-up day as `HeldBack`, with nothing claimed. After the claim the
  steps run on the same browser session: `ready` goes on to the form; a challenge hands off with its
  own reason, and any other stop or a thrown step as `account`, before the form is opened. Since
  slice 3d-2b the worker binds them (`accountStepsPorts`, `wiring.ts`, only while the stored Google
  reads are set up) through `dbAccountSteps` (`accounts/ports.ts`), on the general filler's own
  page: `GenericFormDriver.accountSite` gives `createWorkdaySite` only for the apply URL's own
  Workday tenant, loaded through `open`'s checks, each action behind the driver's guard. Since slice 3d-2c (migration 0141) an account stop's
  handoff is stored at the `account` stage (`apply_handoff.stage`), and Paul's "I'm done" is
  `finishAccountHandoff` (`packages/db`, `account-handoff-write.ts`): only for an `account`
  handoff, the tenant its approved package names (not Paul's own, with a sealed password), it marks
  the tenant `active`, closes the handoff as `account_ready` and moves the application
  `needs_human` → `queued` by `user` (reason code `account_ready`, keyed per handoff;
  `transitionApplication` refuses that move otherwise, `NotAccountReady`, also checking the key
  names that finished handoff). Such a stop sent nothing, so it releases its claim key and
  requisition (`keyChain`, `apply-write.ts`: the next claim takes `<key>#<n>`); one submission
  per application is now the trigger `apply_submission_one_per_application`, with the same
  release, and one claim per approval decision a unique key, so the spent approval never claims
  again. Since 3d-2d it is in the app: `GET /handoffs` gives each item its `stage`, and
  `POST /handoffs/account-done` (session only) calls it, each refusal a fixed `409` code; "Finish it
  yourself" offers "My account is ready" on an account step's card only, with a link to the password
  Northstar saved (Account → How Northstar works → Job site accounts, behind the passkey reveal).

- The credential vault (NS-122, ADR-0010, CRD-001/002/003/005): append-only `vault_secret`
  (envelope-encrypted tenant passwords, one row per version) and `vault_access` (every opening,
  under a Gate decision id) in `packages/db` (`vault-schema.ts`, `vault-write.ts`:
  `storeSealedSecret`, `openSealedSecret`, refused while the `vault` kill switch is off or
  unless the decision is a live approval).
  Sealing, opening and password generation live in `packages/gateways/src/vault/`: the master
  key comes from `VAULT_MASTER_KEY_FILE` (`loadVaultKey`), and the decrypt module (`open.ts`) is
  never exported; a boundary test fails if anything outside `packages/gateways/src` imports it.
  Secrets come back as `VaultSecret`, which prints `[redacted]`. No caller yet (NS-124), and no
  password-manager mirror yet (CRD-004, Q-16).
  Since NS-182 (slice 1, ADR-0024, Accepted) also Paul's own reveal: `revealSealedSecret`
  (`packages/db`) files a `vault_reveal` approval (effective at once, naming the tenant by
  `revealContentSha256`), approves it for Paul and uses it once, in one transaction; the Gate
  refuses that kind everywhere else. `revealTenantPassword` is the one opening
  `@northstar/gateways` exports, and the boundary test allows only the vault's files to name it.
  Since NS-230 also the API route (`apps/api/src/vault-reveal.ts`, the one API file the boundary
  test allows): `POST /vault/reveal/options` and `POST /vault/reveal` (session only) need a
  passkey assertion for the `reveal` ceremony made within a minute and used once (`passkeys.ts`),
  then the `vault` switch on; only then the key is read from `VAULT_MASTER_KEY_FILE` for that one
  reveal. At most 5 reveals a minute; a failed assertion counts toward the sign-in throttle; the
  password goes in the response only. Since NS-245 the reveal challenge is bound to the tenant
  named in `POST /vault/reveal/options` (`{ tenantKey }`): an assertion made for one tenant can't
  reveal another. The boundary test scans the whole repository (`.cjs` and `.jsx` too) and fails
  any `apps/api` file other than `vault-reveal.ts`, its test and `bin.ts` that imports
  `@northstar/gateways`. Since NS-246 (slice 1) also the page: a "Reveal password" button per
  tenant on Account → How Northstar works → Job site accounts (`apps/web`, `src/reveal.ts`, `reveal-button.tsx`) runs the passkey
  prompt against those routes, shows the password once in that row's component state, and clears
  it after 30 seconds, on Hide or when Paul leaves the page; never storage, a cookie or the URL.
  Since NS-246 slice 2 also the reveal's database guards (migration 0095): a `vault_access` row
  under a `vault_reveal` decision must be `reveal_to_user`, and a `reveal_to_user` row needs a
  `vault_reveal` decision; nobody withdraws a reveal (`withdrawApproval` answers `NotFound`, the
  withdrawal trigger refuses it); and its `approval.requested` reads "You asked to see a saved
  password", never naming the tenant.
