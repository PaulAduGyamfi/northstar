# NS-322: Create and sign in to accounts on Workday-style career sites

Status: slices 1, 2a–2d, 3a–3d-2d (#859), 5a and 5b and the Queue's account-step wording (#865) merged; the producer's account part in review (#869)
Requirements: ACC-001…008, VER-001…007, CRD-002…005, APPLY-002, APPLY-006
Rules that apply: ADR-0039 (Accepted, Paul, 2026-12-02), ADR-0002, ADR-0003, ADR-0010, ADR-0014,
ADR-0017, ADR-0024, ADR-0028, ADR-0034, `.claude/rules/gateways.md`

## Why
Paul: "The worst type of applications are the ones that make you create an account first, for
example Workday." Northstar should create the account, sign in, handle the verification email and
reset a forgotten password, so a Workday application needs nothing from Paul but the approval,
or a challenge only he can do (#568, parent #493).

## Behavior
Slice 1 decides how, in ADR-0039, and changes no code:
- Account steps run only inside a submission run, under the package's own approval. A package
  that creates an account always waits for Paul.
- Per-platform account flows, starting with Workday, from recorded pages.
- The password is sealed in the vault before the sign-up form is sent.
- Verification email goes through the stored catcher, over the Gmail connection Paul decided on
  in #566 (NS-320). Until that exists, each verification step is a handoff.
- Consent under Paul's policy; optional and marketing boxes are never ticked.
- One tagged email per tenant.

Later slices, each after Paul accepts the ADR:
1. Package `account` part, derived by the Gate from the stored tenant status; the `new_account`
   policy condition; the per-tenant tag in `mail_tag` and the Gate's check of it; the vault
   opening bound to the package's tenant; the `account_create` switch (migration); the new
   moves `none → needs_human` (`paul_owned`, by `user`) and application `needs_human → queued`
   (`account_ready`, by `user`, only from an account-stage handoff, never after
   `outcome_unknown`); the claim id on `none → creating`; `paul_owned` never back to `none`
   (`packages/domain`, `packages/db`).
2. A recorded Workday sign-up and sign-in page (structure only), and `accounts/workday.ts` with
   its marker tests.
3. The account steps in `submitApplication`, with crash and repeat tests.
4. Verification through the catcher (a handoff until #566's connection exists), and password
   reset. Blocked by NS-320 (#566) for the automatic part.
5. Settings → Accounts: "I already have an account here", and the account handoff's "Show the
   password" and "I'm done" (UI to the #574 standard).

### Slice 3: the account steps inside a submission run
The orchestrator assigned it on 2026-12-09, after #737. It is too large for one PR, so it comes in
parts, each green on its own:
- **3a** (this part): the account-step engine as plain code over ports (`accounts/run.ts`). No
  browser, no caller, no migration.
- **3b**: the Workday side of the engine's `AccountSite` port, built on `checkWorkdayView` (press
  and type inside the one dialog, read again before each action), with its recorded fixtures.
- **3c**: the vault opening bound to the package, its tenant and a live claim (ADR-0039 item 3),
  and the count of new accounts today.
- **3d**: the wiring in `submitGeneric`, the handoff's stage and the application's
  `needs_human` → `queued` move (`account_ready`). It likely needs a migration, cleared with the
  orchestrator first.

#### Slice 3a: the account-step engine (no migration, no caller)
`runAccountSteps(ports, input)` (`packages/gateways`, `src/apply/accounts/run.ts`) takes the
package's `account` part and the run's claim id (the decision id is 3c's vault binding), and answers `ready` (signed in, go on
to the form), `wait` (another run is creating this account), `held_back` (paused, or today's new
accounts are used up) or `needs_human` with a reason code. It follows ADR-0039 item 3's order:
- **Registry first.** No tenant, another account email, or a tenant Paul ever marked his own stops
  before anything is typed. So does `needs_human` or `locked`, where Northstar can't sign in.
- **`sign_in` package:** only an `active` tenant goes on. Anything else stops: a `sign_in` package
  never creates or resets (ADR-0039 item 1, item 3's "a reset is a create path").
- **`create` package:**
  - `active`: sign in. Nothing is created, so a status that moved forward since filing doesn't
    stop the run.
  - Every path that creates asks `account_create` first, a run going on under its own claim
    included.
  - `none`: only while `account_create` is on and fewer than `MAX_NEW_TENANTS_PER_DAY` (3)
    accounts were started today (else `held_back`), `beginAccountCreation` with the claim. A lost
    race reads the tenant again and never creates.
  - `creating` with no sealed password: go on creating only when the start carries this run's
    claim, else `account_incomplete`.
  - `creating` or `verifying` with a sealed password: a crashed run's account. Sign in with the
    stored password first and never create again.
- **Create:** a new password is generated and sealed *before* the sign-up page is filled. Each
  notice is decided: a marketing or unclassified one is never ticked, an optional one only where
  the platform allows it (Workday's terms box, Paul, 2026-12-09), and each one ticked is kept with
  `recordConsent` first; one that can't be kept stops the run. The verification window opens
  *before* the sign-up is sent (the catcher only takes mail after it opened). Then the tenant moves
  to `verifying`, the email is verified, and it moves to `active` and signs in.
- **Verification:** the platform's sender domains come from a fixed table. None known (Workday's
  are open question 1), or reads unavailable, makes the step a handoff (`verify_email`), with
  everything before it done. `resend` is pressed once when the port asks, then the port's
  `no_email` hands off.
- **Sign-in:** the password comes from the vault under the run's decision (`sign_in`). A site
  asking for an email check verifies once and signs in again. A wrong password resets once, in a
  `create` run only: the new password is sealed as a new version before it is typed, then sign in
  again. Still failing moves the tenant to `needs_human` (`sign_in_failed`).
- **Locked:** from `active` the tenant moves to `locked`; from anything else to `needs_human`.
  Either way the run hands off; nothing retries a lock.
- **Challenges:** a CAPTCHA, phone or code check, or a page the platform's checks don't recognize
  is a handoff (`captcha`, `mfa`, `login`, `page_changed`). The tenant keeps its status, so
  Paul's "I'm done" (3d) can move it to `active`.
- **Consent:** each notice is decided by `decideConsent` under Paul's stored policy. Under
  `ask_per_tenant` a box is ticked only for the notice whose SHA-256 the package pinned.
- **A stopped sign-up:** any stop in the sign-up step but the email check (a challenge, an
  unrecognized page, a notice, "this account exists") moves the tenant `creating` → `needs_human`.
  Otherwise the next run would take its sealed password for a crashed run's account and reset a
  password on an account Northstar didn't make (security review of 3a).
- **The daily limit:** the engine's read of today's count is a fast path. Since 3c the write path
  counts again under a lock, so two runs on different tenants can't both take the last one.
- The password goes from the vault or the generator straight to the site port, never into a
  result, span or error. Each step records an `apply.account_step` span with the step, outcome and
  reason only.

#### Slice 3b: the Workday site port (no migration, no caller)
`createWorkdaySite({ page, host, tenantLabel })` (`accounts/workday-site.ts`) is the engine's
`AccountSite` for one browser page already on the tenant's career site.
- It reaches a view only through the recorded openers: the page's own "Sign In" (exactly once, and
  outside any dialog), then email sign-in, then "Create Account" or "Forgot your password?". It
  never presses a third-party sign-in. At most 3 openers are pressed, each followed by a short wait
  for the view to change.
- It acts only on a view `checkWorkdayView` recognized, on the tenant's exact host, through the
  markers it answered, inside the one dialog, each target exactly one match by the browser's own
  count. Each typed value is read back, and the view is read again before the press. A challenge in
  the dialog is `captcha`; anything else unrecognized is `unknown`, with nothing typed or pressed.
- Sign-up's notice is the `richText` at the place the check answered, read as text and kept as the
  account's `terms` (an empty one is unclassified). Its links go to the company's own site, which
  ADR-0039 item 5 doesn't let the flow read, so the dialog's own words are what is kept.
- The terms box is ticked only when the engine kept its notice, after the re-read (the check
  refuses a ticked box), only while the notice reads exactly as the text `openSignUp` handed the
  engine, and must read back ticked. No other box is touched (security review of 3b).
- The notice's kind comes from the box's own marker and fixed words (`noticeKind`): any marketing
  word makes it `marketing` (never ticked), a terms or privacy word `terms`, anything else
  unclassified.
- The view is read again before each keystroke and once more after the tick, with the box as the
  step left it, right before the press.
- The notice is read as rendered text where shown (`innerText`), and only when the browser counts
  as many notices in the dialog as the reader did, so one hidden in a shadow root can't shift it.
- The host is asked again right before every type, tick and press, not only at each read. 3d must
  still bind this to a browser whose guard stops navigation off the tenant's host, like the
  general filler's.
- **Unrecorded pages.** What Workday shows after a press (signed in, a wrong password, a lock,
  "check your email", "this account exists") isn't recorded. So every press answers `unknown`, which
  the engine hands to Paul: a sent sign-up moves the tenant to `needs_human`. Finishing a reset,
  typing a code and resending act on nothing, and no sender domains are named, so every email check
  is Paul's. Open question 4 asks for those pages.

#### Slice 3c: the vault opening bound to the run, and the locked daily limit (no migration, no caller)
- `openAccountSecret` (`packages/db`, `vault-write.ts`) hands out a tenant's newest sealed password
  to an account step, recording the access first, as `openSealedSecret` does. The caller names no
  decision: it passes the run's claim id, and in one transaction:
  - the vault must be unlocked;
  - the claim must be the candidate's, `in_progress`, unfinished and younger than
    `CLAIM_STALE_AFTER_MS` by the Gate's clock, held `FOR SHARE` so it can't finish meanwhile;
  - the claim's decision must be a live approval;
  - that decision's request must hold a stored generic package for the claim's own application
    whose account part names this tenant (the table's foreign key pins the request to
    `application_package`, so a reveal or any other kind never matches).

  The access is recorded under the claim's decision with purpose `sign_in` only: a reset never
  opens the old password. Refusals: `ClaimNotLive`, `NotApproved`, `NotThisAccount`,
  `VaultLocked`, `SecretNotFound`.
- `useAccountPassword` (`packages/gateways`, `src/vault/open.ts`, not exported from the package)
  decrypts it; `dbVaultPorts` binds the port. The engine's `openPassword` takes `sign_in` only.
- `beginAccountCreation` (through `moveAccount`'s `none` → `creating`) counts today's starts by the
  Gate's clock (UTC day) under a per-candidate advisory lock, taken after the tenant's row lock, and
  refuses past `MAX_NEW_TENANTS_PER_DAY` (3, now in `packages/domain`) with `DailyLimit`, writing
  nothing. The engine reads the same constant, and its `beginCreation` port answers
  `daily_limit`, which holds the run back.

### Slice 3c acceptance
- [x] A run's claim, live and under an approved generic package naming the tenant, opens its
  password; a finished, stale or unknown claim, a withdrawn approval, another tenant, a package for
  another application or a request with no generic package opens nothing.
- [x] The access is recorded under the claim's decision, for `sign_in`.
- [x] A fourth start in a UTC day is refused with nothing written; the next day starts again. Two
  starts at the last slot let one through. PGlite runs them one after the other, so the advisory
  lock itself is reasoned about, not tested.
- **Departs from ADR-0039 item 3 (stricter, recorded for Paul):** the ADR has signing in and
  resetting pass "the package's decision id and a purpose code: `sign_in` or `password_reset`".
  3c takes the run's claim id and reads the decision from it, so a caller can't name one, and
  opens for `sign_in` only: a reset seals a new password and never opens the old one. A boundary
  test keeps the older opening under a caller's decision id (`useTenantPassword`,
  `openSealedSecret`) out of everything but the vault's own files and `dbVaultPorts`.

#### Slice 3d-1: the account steps' ports on the real write paths (no migration, no caller)
3d needs the migration lane for its handoff stage and the `account_ready` move, so its first part
builds what needs none:
- `readAccountTenant` (`packages/db`, `tenant-write.ts`, read-only): a tenant's status, registry
  email, Paul's mark, the claim whose run started it (the newest `none` → `creating`) and whether
  that claim is still live by the vault opening's rule. `countAccountsStartedToday` is the engine's
  fast-path count; `hasTenantSecret` (`vault-write.ts`) answers yes or no, never a row or byte.
- `dbAccountPorts(db, masterKey, run, { site, verification })` (`packages/gateways`,
  `src/apply/accounts/ports.ts`) binds every engine port to its own write path: the registry's
  moves and start as `agent:apply` with the run's claim, the `account_create` switch, sealing only
  through `storeAccountPassword` (`storeAccountSecret`, bound to the run like the opening, so a run
  never rotates another tenant's password), opening only through `useAccountPassword` with the
  run's claim, Paul's consent policy and `recordConsent`. The site and the verification wait stay
  the caller's. A port's failure leaves as `AccountPortError` with its cause's class only (a
  database error can quote sealed bytes or a notice's text). A boundary test keeps the unbound
  opening and seal out of `src/apply/accounts/`.
- Under "ask per site" `recordConsent` refuses every notice, the pinned one too, so the run stops at
  `consent` and the tenant goes to Paul until notices are checked against the pinned hash.
- **For 3d-2:** take the tenant key from the package `readDecisionPackage` loaded, never from
  elsewhere, and keep only an error's class from `runAccountSteps`, as the worker's `scrubbed` does.
- Nothing calls it yet: `submitGeneric` still refuses an account step (`AccountStepNotBuilt`)
  until 3d-2 adds the handoff stage and the move back to `queued`.

### Slice 3d-1 acceptance
- [x] The engine over these ports on PGlite creates an account (the start names the claim, the
  password is sealed, the notice kept, the tenant active), signs in with the sealed password
  opened under the claim, and holds back with nothing written while `account_create` is paused.
- [x] The tenant read says whether the starting claim's run is live, finished or stale.
- [x] Sealing refuses a tenant the run's package doesn't name, or a claim that isn't live.
- [x] The ports answer `daily_limit` from the locked count, a plain loss to a second start, and
  false for a stale move, writing nothing.

#### Slice 3d-2a: the account steps inside `submitGeneric` (no migration)
The orchestrator assigned it on 2026-12-09 ("build 3d's rest up to its migration"). It wires the
engine into the submission and needs no new table or status, so it comes before 3d-2c's migration:
- `ApplyPorts.accountSteps` (optional) has two parts. `precheck(candidateId, account)` looks before
  the claim. `run({ candidateId, claimId, account, driver })` is `runAccountSteps` under the run's
  claim, on the submission's own browser session. Unbound, a package with an account step is still
  refused right after the Gate (`AccountStepNotBuilt`). The Queue still can't approve one
  (`missingPackages`) until ADR-0039's wording is built, so nothing reaches this in production yet.
  (Since the wording slice below, it can.)
- **Before the claim** (`accountPrecheck`, `accounts/precheck.ts`): a claim spends the approval's
  one run, so what would only wait or hold is answered first, with nothing claimed. Another run's
  live start on the account is `InProgress`. A paused `account_create` is `HeldBack` with no time,
  and today's new accounts used up is `HeldBack` until the next UTC midnight; both name
  `account_create`. Anything else goes on, and the engine decides again under the claim and the
  write paths' locks.
- **After the claim**, the account steps run first, on the same driver, so the form is reached
  signed in. `ready` goes on to the form exactly as before. A challenge on the account pages hands
  off with its own reason (`captcha`, `mfa`, `login`). Every other stop, a wait or hold the
  precheck lost to a race, and a thrown step hand off as `account`, before the form is opened, so
  nothing was sent. The span keeps the outcome, the stop's code and a thrown step's class only.
- The tenant key is the loaded package's own (`pkg.account`), never anything else (3d-1's note).
- The account steps have their own limit, `ACCOUNT_STEPS_TIMEOUT_MS` (4 minutes): past it they are
  given up as `account` and the browser is closed at once, so a hung page can't outlast the
  submission activity's 10 minutes (RES-005). The email check's 10-minute window doesn't fit
  inside that. Workday's sender domains aren't recorded yet, so today every email check is a
  handoff and nothing waits; 3d-2b sizes the activity's timeout before any wait is bound.
- **Left for later, from the reviews:**
  - 3d-2b binds `precheck` and `run` per call from the `account` they are given (the tenant key
    and claim), never from the worker's own state, with a wiring test.
  - A race the precheck loses (`go`, then `wait` or `held_back` after the claim) spends the
    approval: the application goes to Paul as `account`. It fails closed. Its own reason code
    needs a migration (3d-2c).
  - An account stop keeps no "What the browser saw" record yet: `DIAGNOSTIC_STEPS` and its CHECK
    have no `account` step, which needs a migration (3d-2c). A screenshot of an account page could
    show Paul's email, so 3d-2c decides whether to keep one.
  - A paused `account_create` holds back with no time, so the worker waits in 15-minute steps and
    ends `gave_up_HeldBack` after its 20 waits, a visible dead letter. A used-up day says
    `account_create` too, with the next UTC midnight (the worker's clock; an early wake is held
    again by the database's count).
- **3d-2b** (below, no migration): the worker binds `accountSteps`.
- **3d-2c** (migration 0141, below): the handoff's `stage` and Paul's "I'm done" write path.

### Slice 3d-2a acceptance
- [x] A package with an account step runs the steps under its claim on the same browser session,
  then fills the approved form.
- [x] Another run's live start, a paused switch and a used-up day claim nothing.
- [x] A challenge keeps its reason; any other stop or a thrown step hands off as `account`, with
  nothing typed into the form and the browser closed.
- [x] Unbound, a package with an account step is still refused right after the Gate.
- [x] The Gate refusing asks the account steps nothing, and hung steps are given up at their limit.


#### Slice 3d-2b: the worker binds the account steps (no migration)
- The general filler's browser gets an account view of its own page: `GenericFormDriver.accountSite`
  (optional), built by `createGenericDriver` from an `accountPage` the launcher passes (the same
  Playwright page; `GenericPage = DriverPage & WorkdayPage`). It answers `createWorkdaySite` only
  when the apply URL's own tenant (`accountTenantOf`) is the account's, after loading that URL
  through the same checks as `open` (the host, prohibited sites, public addresses, the request
  guard: one `reach` for both). Every action on it passes the driver's guard first, so nothing
  starts after `close()` or a screenshot. `deferredGenericDriver` forwards it (it may start the
  browser: the account steps come first).
- The run's input carries the loaded package's `applyUrl`, so the steps start on the site the form
  is on.
- `dbAccountSteps` (`accounts/ports.ts`, exported) is the port: `precheck` over the tenant's stored
  rows (`dbPrecheckReads`, shared with `dbAccountPorts`), and `run` over `dbAccountPorts` under the
  run's claim, with the tenant and claim from the call only. A browser with no account view hands
  off (`page_changed`, so `account`) before the vault key is read.
- The worker binds it (`accountStepsPorts`, `wiring.ts`) only while the stored Google reads are set
  up (the reads client and `VAULT_MASTER_KEY_FILE`): the verification wait is
  `createVerificationPort` over the stored catcher, Paul's grant (the reads loops' own `access`) and
  the stored switches and breakers; the vault key is read from its file per run. Unset, a package
  with an account step is still refused (`AccountStepNotBuilt`).
- Timeouts: the account steps keep their 4-minute limit inside the submission activity's 10 minutes.
  Every Workday press answers `unknown` until its after-press pages are recorded (open question 4),
  so no email check waits yet; when one does, its window must fit that limit (3d-2c or later).

### Slice 3d-2b acceptance
- [x] The account view is Workday only, for the apply URL's own tenant, behind `open`'s checks, and
  acts on nothing once the driver is closed.
- [x] The worker binds the steps only with the stored reads set up, per call from the given
  tenant and claim.
- [x] A browser without the account view (a deferred one too) stops before the vault key is read.
- [x] The registry comes first (ADR-0039 item 3): a tenant the engine would stop at once (missing,
  Paul's own, another email, needs Paul or locked) stops before the site loads or the key is read.
- Left for 3d-2c, from the security review: past the 4-minute limit the steps' promise isn't
  cancelled. Browser actions stop (the driver is closed and every account action is guarded), but
  a database write or a verification wait already under way finishes within its own rules. 3d-2c
  sizes any email wait inside the limit.

#### Slice 3d-2c: the account handoff's stage and "I'm done" (migration 0141)
- `apply_handoff.stage` (`form` by default, `account`, a CHECK): `recordNeedsHuman` takes the stage,
  and `submitGeneric` records `account` only for an account step's stop, before the form opened.
  The `apply_submission.needs_human` event carries `stage: "account"` then. `listOpenHandoffs`
  gives each handoff its stage.
- `apply_handoff_done.outcome` also allows `account_ready` (the CHECK widened).
- `needs_human` → `queued` exists now (`nextStatus`), and `transitionApplication` refuses it unless
  by `user` with reason code `account_ready` (`NotAccountReady`), so no other caller can send a
  stopped run back. Its feed line: "You finished the job site's account step: Northstar will
  prepare the application again".
- `finishAccountHandoff` (`packages/db`, `account-handoff-write.ts`), Paul's "I'm done":
  - only an `account` handoff whose submission's outcome is known (`NotAccountStage`), open or
    already `account_ready` (`AlreadyResolved`), for the tenant its approved generic package names
    (`NoAccount`), never Paul's own site (`PaulsOwnAccount`), and only with a sealed password, since
    Northstar signs in with it next (`NoPassword`);
  - the tenant to `active` by `user` (`paul_finished`) from creating, verifying, needs_human or
    locked; the handoff resolved once as `account_ready` while the application still waits on Paul
    (`NotNeedsHuman`); then the move by `user`, keyed `application:<id>:handoff:<handoffId>:requeue`;
  - each step is safe to repeat: a second click replays the move (`replayed: true`).
- `transitionApplication` checks, in the move's own transaction, that the move's key names this
  application's `account` handoff closed as `account_ready`, so no caller can send back a run
  whose form may have gone out by naming the reason code alone.
- The next round can claim: a submission an account step stopped before the form, closed as
  `account_ready`, sent nothing, so it releases its claim key and requisition (`keyChain`,
  `apply-write.ts`): the next claim takes `<key>#<n>`, and any earlier row not released still
  replays or refuses. The unique key on one submission per application is replaced by a trigger
  (`apply_submission_one_per_application`) with the same release rule, under the application's
  row lock. `readDiagnostic` reads the newest round's. One claim per approval decision
  (`apply_submission_decision_unique`): the spent round's decision only replays its ended claim,
  so nothing reuses it.
- "I'm done" moves nothing for an application that no longer waits on Paul, and a repeat only
  replays the move (the next round may have changed the account since). It also takes a tenant at
  `needs_human` (a sign-up that stopped before its email check is moved there) or `locked` (Paul
  unlocked it himself) to `active`, beyond ADR-0039 item 7's creating and verifying: both moves
  exist in `nextAccountStatus`, and the call is Paul's.
- The pipeline's next run files a new round under a new package id (the producer derives the mode
  from the stored status: `active` signs in), for a new approval. The spent decision and claim are
  never reused.
- Not in this slice: the API route and the "I'm done" and "Show the password" buttons (3d-2d, no
  migration), an `account` step in `DIAGNOSTIC_STEPS`, and a reason code for a lost precheck race.

#### Slice 3d-2d: "My account is ready" in the app (no migration)
- The API's `GET /handoffs` gives each item its `stage` (`form` or `account`), and
  `POST /handoffs/account-done` (session only, `{ handoffId }`) calls `finishAccountHandoff`:
  `{ replayed }`, `404 not_found`, or a `409` with a fixed code per refusal (`not_account_stage`,
  `already_resolved`, `not_needs_human`, `no_account`, `own_account`, `no_password`,
  `account_changed`).
- "Finish it yourself" shows, on an account step's card only, that nothing was sent yet, a link to
  the password Northstar saved (Settings → Job site accounts, behind Paul's passkey: no new
  "Show the password" button, the existing reveal is the one way in), and an "My account is ready"
  button in place of "I submitted it" (nothing was sent, so that would record a wrong status);
  "I gave up" stays. Each refusal is worded (`accountDoneMessage`).

### Slice 3d-2d acceptance
- [x] `POST /handoffs/account-done` needs Paul's session, finishes once and replays, and answers
  each refusal as its own code (`apps/api/src/handoffs.test.ts`).
- [x] Only an account step's card offers "My account is ready", and each refusal reads in plain
  words (`apps/web/src/handoffs.test.ts`).

### Slice 3d-2c acceptance
- [x] An account stop's handoff is stored at the `account` stage, any other at `form`.
- [x] "I'm done" marks the tenant active, closes the handoff as `account_ready` and sends the
  application back to `queued` by Paul, once.
- [x] A form's handoff, a closed one, one with no sealed password and an application that moved on
  are refused, moving nothing.
- [x] `needs_human` → `queued` is refused to anyone without Paul's `account_ready` and a key naming
  a finished account handoff.
- [x] The next round claims the same posting once Paul finished the account; a form stop or an open
  account handoff still replays the first claim, and the database refuses a second row otherwise.
- [x] The spent round's approval never claims again, and a repeated "I'm done" changes no account.

#### The Queue's account-step wording (no migration)
The orchestrator agreed the plan on 2026-12-10, so the Workday flow can be approved at all:
- To approve's card words an account step without a click (`siteLines`,
  `apps/web/src/generic-package.ts`):
  - `create`: "Northstar will also make an account on this site, with an email address just for
    it. It also accepts the site's terms for job seekers. It makes a password for the account and keeps
    it safe. You can see it under Job site accounts."
  - `sign_in`: "Northstar will also sign in to the account it made for you on this site."
  - The host stays on its own line above ("Job site: <host>"): inside a sentence it fails the
    reading bar (a Workday host is one long hard word).
- ADR-0039 item 1's sentence names "your name, email, phone and address"; the card names only what
  the Workday sign-up types (`createWorkdaySite`: an email address for this site and a password it
  makes), so it never says more than happens (security review).
- `missingPackages` no longer keeps a package with an account step out: it is approved like any
  generic package, only alone on its own card (`approve_alone_site`), never from the
  notification's page (`approve_in_queue`), never by a policy (`new`, `new_account`, and
  `submitGeneric`'s own `PolicyNotAllowed`). The Gate's checks (`deriveAccount`) are unchanged.
- ADR-0039 item 2's "Northstar can't see this form until it signs in" line comes with the
  producer that files a package with no first page (the next part), before any producer sets
  `account`.

### Wording acceptance
- [x] A stored package with an account step isn't missing (`generic-package-approval.test.ts`).
- [x] The card says what the account step does, naming the site (`generic-package.test.ts`,
  `approval-queue.test.tsx`).
#### The producer's account part (no migration)
The orchestrator agreed the plan on 2026-12-10 (#568's "Remaining" note):
- `accountPartFor` (`packages/pipeline`, `generic-account.ts`): for an apply page on a job site
  behind an account wall (`accountTenantOf`: Workday), before the page is read, the producer
  assigns the tenant its own tag (`assignTag` for the tenant: one address per site, kept for good,
  VER-007), registers the tenant under it (`registerTenant`; a tenant registered earlier keeps its
  own address), and reads its status. `active` gives `sign_in`, any other usable status `create`,
  and no notice is pinned. The Gate derives the mode again (`deriveAccount`).
- It stops for Paul, with `account_needs_you` and nothing opened, on Paul's own account, a tenant
  at `needs_human` or `locked`, an address that already has its own `+` part (it would make Paul's
  own address the account's, beside one he may have; security review), or a sign-up while the
  consent policy is "ask per site" (no notice
  is checked one by one yet, so the Gate would refuse it). The application page words it ("Northstar
  can't use its account on this job site, so you apply there yourself") and links to Job site
  accounts.
- The guard: the queueing rule never queues a job whose page is on such a site
  (`queueMayOpen`, `ACCOUNT_WALL_FORMS_READY = false`). Workday's posting page has no form before
  sign-in, so the read would answer `not_a_form` and the job would use a day's slot for nothing.
  It lifts once Paul records the pages after sign-in (open question 4) and the filler maps them
  (ADR-0039 item 2, with the Queue's "can't see this form until it signs in" line). Paul's own
  "Prepare an application" on such a job stops too, before anything is registered or opened, with
  `account_wall_not_ready` ("Northstar can't fill this job site's form yet, so you apply there
  yourself"). The account part runs only once the flag is true.
- A tenant first registered on another of Workday's data-centre hosts stops with
  `account_needs_you` before the page is read, since the Gate files only on the registered host
  (`readAccountTenant` now gives `tenantUrl`; reviewer). The registry is read first, so a tenant
  registered earlier keeps its address and gets no new tag.

### Producer acceptance
- [x] A Workday job's package carries `create` under the tenant's own tagged address, and the
  tenant is registered (`prepare-generic.test.ts`).
- [x] A second round reuses the same address; another site's package has no account step.
- [x] A tenant waiting on Paul, "ask per site", an address with its own `+` part and another
  Workday host stop for Paul before the page is opened; a tenant registered earlier keeps its
  address, and an active one signs in (`generic-account.test.ts`, which makes only the run's own
  moves: `paul-owned-boundary.test.ts` keeps Paul's mark to packages/db and the API).
- [x] While Workday's forms aren't ready, Paul's own prepare stops with `account_wall_not_ready`,
  registering nothing.
- [x] The queue never queues a Workday page while its forms aren't ready, and still asks the
  caller's check otherwise (`queue.test.ts`).

### Slice 2d: Workday's account pages, recorded and recognized (no migration, no caller)
Paul approved recording one public Workday career site on 2026-12-04
(`specs/NS-322/recorded-workday.md`: GET only, nothing typed, structure only). It answered
ADR-0039's open question 2 (the notice is in the page without pressing anything) and the
forgot-password markers of question 1. Sender domains and link hosts still need a real email.
- `accounts/workday.ts` (plain code, no browser): `WORKDAY_MARKERS`, the `data-automation-id`s of
  the four views (the sign-in choice, sign-in with email, forgot password, create account) and the
  buttons that open them.
- `collectWorkdayView`, self-contained in the page like `collectPage`: the one `role="dialog"`'s
  elements (tag, type, marker, name, role, required, checked, editable, shown), how often each
  marker a step acts on appears in the whole page, and how much sits in the dialog's CAPTCHA slot
  or frames. No dialog, or two, is `null`.
- `checkWorkdayView(answer, view)` in Node:
  - the view's own fields, each exactly once in the dialog and in the whole page, of its type and
    shown;
  - exactly one shown `click_filter` press target (a `div` with `role="button"`), and the view's
    own hidden submit, no other view's;
  - on create, the one unticked agreement box, and the notice: exactly one `richText` between the
    last password field and the box (never the password rules above the fields), answered by its
    place;
  - nothing in the CAPTCHA slot and no frame in the dialog (a challenge, ADR-0003);
  - no other control to fill or tick, native or built by a script (`role="checkbox"`,
    `combobox`, `textbox`…, `contenteditable`), shown or not; the honeypot (`beecatcher`) is
    never a field.

  It answers the markers to act on, whether the box is marked required, and the notice's place,
  never a value. Slice 3 acts only inside the one dialog (`[role="dialog"] [data-automation-id=…]`,
  exactly one match), reads the view again right before it types or presses (NS-256), and checks
  the page's own "Sign In" (outside any dialog) by its own count. `findOpener` takes only the
  dialog's openers and needs a shown button.
- The recorded views as synthetic fixtures (`accounts/test/workday-recorded.ts`), checked by a
  test, as NS-142 did. No caller: the run's account steps (slice 3) press and type.

### Slice 2a: Paul's "I already have an account here" mark (no migration)
Owner since 2026-12-03: agent 4, branch `ns-322-2`. The orchestrator split the files: this ticket owns
`apply/accounts/`, the tenant registry and consent code in `packages/db`, `nextAccountStatus`
and Settings → Job site accounts; agent 3 owns `apply/browser/` and the generic package paths.
- `nextAccountStatus` (`packages/domain`) allows `none` → `needs_human`. `moveAccount`
  (`packages/db`) allows it only by `user` with reason `paul_owned` (`PAUL_OWNED_REASON`); any
  other actor or reason is `NotPaulsMove`.
- Once a tenant has ever carried `paul_owned`, `moveAccount` refuses every move to `none`
  (`PaulOwned`), Paul's included, checked under the tenant's row lock. So `beginAccountCreation`
  never starts an account beside his (ACC-006).
- `markAccountPaulOwned` registers the tenant as Paul's (`tenant.registered` by `user`) under his
  own address and makes the move. Marking it again answers `alreadyMarked`; a tenant Northstar
  already started is refused with its status (`AlreadyStarted`), and so is a tenant registered
  earlier under another address (`RegisteredWithOtherAddress`: the registry can't change). A
  repeat mark answers `alreadyMarked` with the current status. The `paul_owned` reason is refused
  on every other move, by anyone (`NotPaulsMove`). No caller yet: Settings → Job site
  accounts (slice 5) and the Workday tenant key from a link come later.
- No migration: `paul_owned` already fits the reason pattern and `user` the actor CHECK. The rule
  lives in the one write path, as `NotPaulsMove` already does.

### Slice 2b: the package's account part, decided by the Gate (no migration)
Agent 3 agreed to the shape (through the orchestrator, 2026-12-03).
- `PackageAccount` (`packages/domain`, `package-account.ts`): `tenantKey`, `mode` (`create` or
  `sign_in`), `email`, `noticeSha256` (hex or null). `GenericApplicationPackage` gains
  `account: PackageAccount.optional()`, so it is in `genericPackageSha256`, and a package without
  one hashes exactly as before. The known ATSs have no account walls, so `ApplicationPackage`
  doesn't change.
- `PackageFacts` gains `newAccount?: boolean`. `evaluatePolicies` fails a rule with `new_account`
  when it is true, so a package that creates an account always waits for Paul; one that only signs
  in may go by policy under the usual conditions (a generic package still never does, ADR-0034
  item 9). Facts stored before keep parsing.
- `requestGenericPackageApproval` runs `deriveAccount` (`packages/db`, `tenant-write.ts`) inside
  its filing transaction, under the tenant's row lock: an unregistered tenant
  (`package.account.tenantKey`), another address (`package.account.email`), a tenant at
  `needs_human` or `locked` (`package.account`, Paul's own account included) and a producer mode
  that isn't the derived one (`package.account.mode`) are each an `InvalidRequest` naming the field
  only. `active` derives `sign_in`; `none`, `creating` and `verifying` derive `create`. The facts
  then carry `newAccount`.
- Also refused (security review): a tenant on another host than the apply URL's
  (`package.account.tenantKey`: Paul's approval names one site), and any tenant Paul ever marked
  his own, whatever its status now (`package.account`).
- Consent fails closed until the consent slice checks notices: under `auto` a pinned notice is
  refused (`package.account.noticeSha256`); under `ask_per_tenant` a `create` package is refused
  (`package.account`), while `sign_in` files.
- (Since the producer slice above, `prepareGenericPackage` sets it: `preparePackage` registering the tenant and its tag first came
  with the Workday flow.)
- The host check is exact for now, so a tenant registered on one Workday data-centre host
  (`acme.wd1…`) refuses a package on another (`acme.wd5…`). The Workday slice replaces it with the
  platform's own tenant key from the apply URL (ADR-0039 item 3), which must equal
  `account.tenantKey`.
- A re-filing after the tenant's status changed is refused like the Gate's other stored-value
  checks, not answered as a replay: the producer's slice treats that refusal as a new round.
- Lock order: filing takes the tenant's row, then the approval rows. The vault opening (slice 3)
  must keep the tenant lock after any decision lock, or take none, so no cycle forms.
- For the run's slice (3): the gateway checks the tenant again when it acts (registry first,
  ADR-0039 item 3): a status, mark or email that changed since filing stops it, and a `create`
  run that loses `beginAccountCreation` signs in or waits, never creates.

### Slice 2c: the account claim, the `account_create` switch and the database's guards (migration 0128)
The orchestrator gave this ticket the migration lane after #629.
- `tenant_account_status.claim_id` (nullable; a composite foreign key to `apply_submission`'s new
  `(id, candidate_id)` unique key keeps it the candidate's own claim; a CHECK keeps it to `none` →
  `creating`). `beginAccountCreation` and `moveAccount` take an optional `claimId`;
  one on any other move is `InvalidClaim`. The run's slice uses it: a retry with the same claim
  goes on creating, any other run gets `account_incomplete` (ADR-0039 item 3).
- The `account_create` kill switch (`SUBSYSTEM_PATTERN`), named "Creating accounts on job sites"
  (`part-names.ts` and its web copy). It is on the not-built lists until the Workday flow uses it,
  so Status shows it only while paused.
- A `BEFORE INSERT` trigger on `tenant_account_status` (`tenant_account_status_guard`, raising
  `check_violation`) holds the account rules for every insert, not only `moveAccount` (security
  reviews of 2a and 2c): it locks the tenant's row, refuses a move whose `from_status` isn't the
  current status (so a raw insert can't start a second account, ACC-006, or one beside Paul's), and
  allows only `nextAccountStatus`'s moves (copied), only Paul out of `needs_human`, the `paul_owned`
  reason only on Paul's own `none` → `needs_human` and that move only with it, and never `none` on
  a tenant that ever carried it.

### Slice 5b: the verification wait over the stored grant (no migration, no caller)
The orchestrator relayed Paul's acceptance of ADR-0040 on 2026-12-03 (in chat) with a third use:
verification-email reads during account creation, read-only, for that window only, behind
`google_reads` and the `google` breaker. Item 6 says so; the status stays Proposed until Paul
confirms it on this slice's PR, since a relayed message isn't his own record.
- `VerificationPort` (`packages/gateways`, `src/apply/accounts/verification.ts`): `open(candidate,
  request)` before the step that sends the email, `wait(candidate, windowId)` after it; purposes
  `sign_up`, `sign_in`, `password_reset`. Results in the gateway's own words (it doesn't depend on
  `packages/inbox`).
- `createVerificationPort` (`apps/worker/src/verification-port.ts`) binds it to the stored catcher
  (`dbWindowStore`), `pollWindow` and a Gmail reader made from `googleReadAccess`. `open` swaps the
  grant before opening a window, so nothing is opened when reads can't happen. The token is held
  per window in memory (at most 8; dropped at the window's end even with no wait, on a resend and
on a failed wait), and the next `wait` swaps again. The port builds its Gmail reader itself,
through `pausableReads` and the `gmail` breaker; reads paused or held back during a wait answer
`unavailable`, never a resend. A timed-out window goes
  to `catcher.timeout`: one `resend`, then `needs_human` (`no_email`).
- `pollWindow` now awaits each offer (`PollCatcher`): the stored catcher answers through a
  promise, which the loop read as no result, so a code would have been missed until the window
  ended.
- Password reset's own steps wait for the Workday recording.

### Slice 5a: "Accounts you already have" on Settings → Job site accounts (no migration)
- `accountTenantOf` (`packages/domain`, `account-tenant.ts`, plain code): a pasted https link on
  `<tenant>.wd<N>.myworkdayjobs.com` (default port, no user name) gives `workday:<tenant>` and the
  site's root URL, the same key for any data centre or site (ADR-0039 item 3). Anything else is
  null: Workday is the one account-wall platform Northstar knows. The link is never fetched or kept.
- `POST /accounts/mine` (session only, `apps/api/src/accounts.ts`, `{ link }`, at most 2,000
  characters) calls `markAccountPaulOwned` under Paul's stored contact address (bound in
  `bin.ts`). It answers `marked` or `already_marked`; `400 not_an_account_site`; `409 no_contact`
  or `already_started`; `503 unavailable`. Codes only, never the link.
- A tenant registered earlier under another address (its tag, or Paul's address before he changed
  it) is now marked all the same, where slice 2a refused it (`RegisteredWithOtherAddress`, removed):
  the refusal left it at `none`, free for Northstar to start an account beside his (both reviews
  of 5a). The stored address never changes and is never used for a marked tenant.
- `listTenants` gives each tenant `paulOwned` (ever marked), passed on by `GET /accounts`. The
  page reads such a tenant "Your own account. Northstar won't make one here." in place of "Needs
  you", with no Reveal password (Northstar holds none for it).
- The page's "Accounts you already have" card (`mark-mine-form.tsx`): one link field and the
  button "I already have an account here", answers worded by `markWords`.
- A boundary test (`packages/db/src/paul-owned-boundary.test.ts`) fails on any file naming
  `markAccountPaulOwned`, `PAUL_OWNED_REASON` or `paul_owned` outside the write path, its tests and
  `apps/api/src/bin.ts`, where the one call sits in the accounts endpoint's port (security review
  of 2a).
- The account handoff's "Show the password" and "I'm done" (slice 5's rest) come with the run's
  account steps, which make that handoff.

## Acceptance criteria
Slice 3b:
- [x] Sign-up is reached through the recorded openers only, never a third-party sign-in, and its
      notice is read at the answered place (`workday-site.test.ts`).
- [x] It fills only the answered fields, ticks only the answered box and only when asked, reads
      each value back and presses only the shown target, never the robots-only field.
- [x] Off the host, a challenge, a target counted twice or an unknown control acts on nothing.
- [x] Every press answers `unknown` until its result page is recorded; a new account through the
      engine ends at Paul with the tenant moved to `needs_human`.

Slice 3a:
- [x] A `sign_in` package on any status but `active` stops before anything is typed, and never
      creates or resets (`run.test.ts`).
- [x] A new account's password is sealed before the sign-up page is filled, and the verification
      window opens before the sign-up is sent.
- [x] Two runs on one new tenant start one account; the loser never creates (ACC-006).
- [x] A crashed run's account (sealed password, `creating` or `verifying`) is signed in to, never
      created again; one with no password continues only under its own claim.
- [x] A wrong password resets once and signs in; failing again moves the tenant to `needs_human`.
- [x] A marketing or unclassified notice is never ticked; a ticked one is recorded first.
- [x] Paused or over the daily limit holds back before anything is started.
- [x] No password reaches a result, span or error.

Slice 2d:
- [x] Each recorded view is recognized as itself and never as another (`workday.test.ts`).
- [x] A doubled, mistyped or hidden field, a second press target, two views' submits, a missing
      agreement box or notice, and any other control to fill are refused.
- [x] The robots-only field is never a field, though it shows on every view.
- [x] A marker that appears again outside the dialog, a challenge, a script-built control, a
      hidden or ticked box, and a missing notice with the password rules still there are refused
      (both reviews of 2d).
- [x] The reader, run from its own source, reads only one open dialog, stops one past its limit,
      and reports hidden elements as hidden.

Slice 5b:
- [x] With reads paused, `open` opens no window and reads nothing (`verification-port.test.ts`).
- [x] A code mail ends the wait `verified` with the token swapped at `open`, once.
- [x] No mail asks for one resend; the next wait swaps a fresh token and finds the code; nothing
      after the resend hands off with `no_email`; a broken grant then answers `unavailable`.
- [x] Reads paused during a wait answer `unavailable`, with no read and no resend.
- [x] A window opened and never waited on, and a failed wait, keep no token; at most 8 are held.
- [x] `pollWindow` finds the code through an async catcher (fails without the `await`).

Slice 5a:
- [x] A Workday link on any data centre or site gives one key; any other link, port, scheme or a
      user name gives none (`account-tenant.test.ts`).
- [x] The endpoint needs a session, marks only the parsed tenant and words each refusal as a code
      (`apps/api/src/accounts.test.ts`).
- [x] A marked tenant lists as Paul's own (`tenant.test.ts`) and reads so on the page, without
      Reveal password (`apps/web/src/accounts.test.ts`, screenshots at 390 and 1280).
- [x] Only the API's session wiring names the mark (`paul-owned-boundary.test.ts`).

Slice 2c:
- [x] Raw inserts that break Paul's mark, start from a stale status or make a move the rules don't
      allow are refused by the database (`tenant.test.ts`).
- [x] A real claim is stored on the start; a claim id is refused elsewhere and must be a real,
      own claim (`tenant.test.ts`).
- [x] `account_create` can be paused (`tenant.test.ts`); the name and not-built parity tests pass.

Slice 2b:
- [x] A changed account part changes the package's hash; no account part hashes as before
      (`generic-package.test.ts`).
- [x] A package that creates an account never goes by policy (`approval.test.ts`).
- [x] The Gate derives the mode from the stored status and refuses every mismatch by field
      (`generic-package-approval.test.ts`).

Slice 2a:
- [x] Only Paul, with reason `paul_owned`, moves a tenant from `none` to `needs_human`
      (`tenant.test.ts`).
- [x] A tenant Paul marked never goes back to `none`, so `beginAccountCreation` can't start
      there; any other tenant still can (`tenant.test.ts`).
- [x] Marking twice stores one move; a tenant Northstar started is refused (`tenant.test.ts`).

Slice 1:
- [ ] `docs/adr/0039-accounts-on-account-wall-career-sites.md` exists with Status Proposed and
      the house sections.
- [ ] The ADR names the functions it builds on, and each exists on `main`.

Whole ticket (later slices), from #568:
- [ ] A Workday application goes from a new account to submitted with no human step besides the
      Gate approval, or a challenge handoff, against recorded structures.
- [ ] Running the same new-tenant flow twice creates exactly one account (ACC-006).
- [ ] A verification link to another host is never opened (VER-004).
- [ ] No code, link or password is found in logs, spans, events or the feed (VER-005).

## Failure modes
Slice 1 changes no code. The ADR covers each dependency (site, Gmail, vault) in items 3, 4 and 9.

## Observability
None in slice 1. ADR-0039 item 10 sets the later spans and events.

## Out of scope
- Any code. The Workday adapter's slices come after Paul accepts the ADR.
- The stored Gmail connection itself (#566, NS-320, its own ADR).
- The 1Password mirror (CRD-004).
- iCIMS and Taleo flows.
- Third-party sign-in (ACC-010).

## Open questions
1. Workday's verification sender domains and link hosts (ADR-0039's open question 1): from a real
   email. Its forgot-password markers and notice (question 2: readable without pressing anything)
   come from the 2026-12-04 recording (slice 2d).
2. ADR number: 0035 to 0038 are used on other open branches (ns-319, #583, ns-328-s4a), so this
   one is 0039.
3. The recorded agreement box ("I agree") shows no required mark, and ADR-0039 item 5 never ticks
   an optional box. Answered by Paul in this ticket's session on 2026-12-09: "Northstar may tick
   the Workday terms box after recording the notice." So Northstar may tick that one account-terms
   box (`createAccountCheckbox`) on Workday sign-up, and only after its notice is decided and kept
   in `consent_record` under his consent policy (`decideConsent`, `recordConsent`). Marketing and
   every other optional box stay unticked. Slice 3 builds it and notes it in ADR-0039.
4. What Workday shows after each press: signed in, a wrong password, a lock, "check your email"
   (and its sender domains, question 1), "this account exists", and the reset and code pages.
   Recording them means creating a real account on a Workday site under Paul's name, which only
   Paul can approve. Until then every press is a handoff (slice 3b).
