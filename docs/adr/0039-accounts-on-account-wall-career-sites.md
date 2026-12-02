# ADR-0039 — Accounts on account-wall career sites: created and signed in under the package's approval

**Status:** Accepted (Paul, 2026-12-02: "Yes" to Northstar creating and signing in to accounts) · **Date:** 2026-12-02 · **Amends:** ADR-0034 item 8 ("this ADR adds no
sign-in"); ADR-0034 items 5 and 6, for pages behind an account (item 3 below); ADR-0010 item 3,
by putting off the password-manager mirror (item 8 below)

## Context
Workday, iCIMS and Taleo make Paul create an account per employer before he can apply
(requirements 15: ACC-001…008, VER-001…007, CRD-001…005; APPLY-002). Paul wants Northstar to create
those accounts, sign in, handle the verification emails and reset forgotten passwords (#568,
parent #493). Workday comes first.

Most parts already exist, with no caller:
- the tenant registry and account statuses (NS-124: `registerTenant`, `beginAccountCreation`,
  `moveAccount`, `nextAccountStatus`);
- the consent policy and notice records (`decideConsent`, `recordConsent`);
- the vault (NS-122: `generateTenantPassword`, 24 characters; `storeTenantPassword`;
  `useTenantPassword`, which opens only under a live Gate decision and records the access);
- the stored Verification Catcher and its window polling (NS-148/151: `createStoredCatcher`,
  `dbWindowStore`, `pollWindow`, `checkLink`);
- the browser driver (ADR-0028) and the general form filler (ADR-0034).

Several things force the design:
- **An account is something sent under Paul's name.** Creating one types his name, email and
  phone into a site and accepts its terms. ADR-0002 puts anything sent under his name behind the
  Gate. Today the Gate's only auto-approvable kind is an application package (ADR-0017).
- **The vault opens only under a live decision.** `useTenantPassword` refuses without one, so
  every sign-in needs an approval it serves.
- **The application form sits behind the account.** ADR-0034's read-only visit before approval
  (item 5) sees only the sign-in wall on these sites, never page 1 of the form.
- **Gmail can't be read by an unattended run yet.** ADR-0014 keeps the Gmail token in memory for
  one run, after Paul's consent in his browser, with no refresh token. A submission runs in the
  worker, with nobody there to consent. Paul has decided to change that for reads (#566, NS-320).
  That ADR is not written yet.
- **The account email must stay fixed per tenant** (VER-007), while today's package email is the
  application's own tagged address (NS-248).
- **No evasion** (ADR-0003). CAPTCHAs and SMS or phone checks stay Paul's.

## Decision
1. **One approval covers the account and the application.** Account steps happen only inside a
   submission run, after the package's approval took effect, under that same decision. There is
   no separate account request.
   - The package gains an `account` part in its hashed content: the tenant key
     (`<ats>:<tenant>`), whether the run may create an account (`create` or `sign_in`), the
     account email, and, under the `ask_per_tenant` policy, the notice hash Paul accepts (item 5).
   - The Queue words it: "Northstar will create an account on <host> with your name, email,
     phone and address, and accept its candidate terms." The password is never part of the package or its
     hash.
   - **The tenant exists before filing.** The producer (`preparePackage`) calls `registerTenant`
     and assigns the tenant's tag (item 6) before it builds the package, so the package's account
     email is the registry's. The run refuses a package whose account email differs from the
     registry's.
   - **The Gate decides `create`, never the producer.** `requestPackageApproval` reads the
     tenant's stored status, as it derives every other fact (NS-213). `active` makes the package
     `sign_in`. `none`, or `creating` or `verifying` left by a crash, makes it `create`, and the
     `new_account` fact comes from that. A tenant at `needs_human` or `locked` isn't filed at all:
     the producer stops with `package.needs_human`, reason `account_needs_you`, since Northstar
     won't create there and can't sign in. A producer's own value is
     refused when it differs.
   - A package with `create` never goes by policy. `evaluatePolicies` gains a `new_account`
     condition that fails it. Creating an account leaves a lasting record on a third party's site
     and accepts its terms, so Paul taps once per new employer. A package that only signs in may
     go by policy under the usual conditions. Under ADR-0034 item 9, a generic package still
     never does.
   - **A `sign_in` package never creates.** If the run finds the tenant anything but `active`, or
     reaches any create path, it stops with `needs_human` before sending anything. The tenant may
     have changed since filing.
2. **Account steps are deterministic, per platform.** `packages/gateways/src/apply/accounts/`
   holds one flow per platform: `workday.ts` first. Each flow finds the sign-up, sign-in,
   verify and forgot-password pages and their fields by the platform's own stable markers. For
   Workday these are expected to be its `data-automation-id` attributes; the slice-2 recording
   confirms or replaces that. The markers are written from a recorded page, structure only, as
   NS-142 did, and checked by a test. No model reads these pages. The flow stays on the tenant's
   exact host and ADR-0034 item 7's derived hosts.
   - **Pages behind the account** use ADR-0034's filler (or a known adapter later), under its
     rules, with one change: the read-only visit before approval can't see them. So every page
     behind the wall, page 1 included, is mapped after approval, from ADR-0034 item 6's approved
     value set. Paul approves values, not each field. That loosens ADR-0034 item 5's pin for
     these sites only. The Queue says so: "Northstar can't see this form until it signs in. It
     will fill it with only these values."
3. **Order inside the run, safe to repeat** (ACC-002/003/005/006). After the Gate check, the
   re-hash and the claim:
   - **Registry first.** `registerTenant`, then read the tenant's status.
   - **`active`:** sign in.
   - **An account Paul made himself** (ACC-006). Northstar can't try signing in first: it has no
     password for an account it didn't make, and Paul's own account uses his plain address, not
     the tenant's tag. So Settings → Accounts lets Paul mark an employer "I already have an
     account here". That registers the tenant with his plain address and moves it `none` →
     `needs_human`, reason `paul_owned`. That move doesn't exist today: a later slice adds it
     to `nextAccountStatus`, by `user` only. Northstar never creates there. Once a tenant has any
     `paul_owned` move, `moveAccount` refuses every later move to `none`, whatever its status,
     though the domain allows `needs_human` → `none` otherwise. Otherwise a later `create`
     package could make a second account. Applying there stays a handoff until Paul resets that
     account through Northstar (a later slice). This replaces ACC-006's "attempt sign-in" with
     the registry plus Paul's mark.
   - **`none`, package `create`:** `beginAccountCreation`. Only the caller it returns `creating`
     to creates. `AlreadyStarted` never creates a second account. It waits like `InProgress` only
     when the status is `creating` or `verifying` and another run's claim is live. At
     `needs_human` or `locked` it stops at once with a handoff.
   - **Create:** generate the password and seal it with `storeTenantPassword` *before* the
     sign-up form is sent, so a crash after sending never loses it. Then fill the sign-up page,
     handle consent (item 5), press its one submit (NS-255's rules), move the tenant to
     `verifying`, verify the email (item 4), then move it to `active`.
   - **`creating` with no sealed password** (a crash between `beginAccountCreation` and the seal):
     the sign-up was never sent, since the seal comes first. The `none` → `creating` move stores
     the submission's claim id (a new column on `tenant_account_status`; today it holds only the
     status and reason). A retry checks it under the tenant's row lock: the same claim goes on
     creating. Any other run gets `needs_human`, reason `account_incomplete`.
   - **`creating` or `verifying` with a sealed password, left by a crashed run:** try signing in
     with the stored password before anything else. Never create again.
   - **Sign-in fails:** reset the password once (forgot-password, item 4). The new password is
     generated and sealed as a new version *before* it is typed into the site, as at sign-up.
     Then sign in again. Still failing moves the tenant to `needs_human`. A reset is a create
     path for item 1's rule, and the `account_create` switch (item 9) holds it back.
   - **The site says the account is locked:** from `active`, move the tenant to `locked`, as the
     domain defines it (a reset brings it back). From any other status, move it to `needs_human`
     with reason `locked`. Nothing retries a lock in a loop: one reset, then `needs_human`.
   - **Every vault opening is bound to this package and tenant.** Creating doesn't open the vault,
     since the new password is already in hand. Signing in and resetting pass the package's
     decision id and a purpose code: `sign_in` or `password_reset`. Today `openSealedSecret`
     only checks the decision is a live approval of the candidate. This ADR adds, in the same
     transaction:
     - the decision's request is `application_package`;
     - its stored package's `account.tenantKey` equals the tenant being opened;
     - the decision has a live, unfinished submission claim, so a spent round's approval opens
       nothing;
     - the purpose is one of those two codes.

     `vault_access` records each opening (CRD-003). The `vault` kill switch (CRD-005) stops every
     sign-in at once.
   - **The password reaches only the password field.** The flow types it into the one
     `type=password` field its markers name, straight from the `VaultSecret`. It is never part of
     a fill map, a package or anything hashed. An error from that step reaches spans and dead
     letters as its class name only.
   - **One tenant key per employer.** The key is the platform's tenant name from the apply URL,
     never its data-centre number or site path. For Workday, `acme.wd1…/External` and
     `acme.wd5…/Careers` are both `workday:acme`. Otherwise ACC-006's guard wouldn't hold across
     links.
   - The session lives only in that run's browser context. Cookies are never stored, so every run
     signs in again. ACC-003's "session reuse while valid" is limited to one run.
4. **Verification email through the catcher.** A step that expects an email opens a verification
   window (`buildWindow`: the tenant, the purpose, the platform's sender domains from a fixed
   table, 10 minutes) and runs `pollWindow` over the stored catcher.
   - **The window is tied to the tenant.** Workday sends every tenant's mail from the same
     domains, so sender and time alone aren't enough. A message must also be delivered to this
     tenant's own tag (item 6, read by `tagFromDeliveredTo`). `windowMatches` gains that check.
   - Codes are typed only into the field the flow names. A link is opened only on the tenant's
     exact host, or a platform host a recording shows (open question 1). `checkLink` today also
     accepts subdomains, so it gains an exact-host mode for this. It opens in the same context,
     on the same hosts.
   - No email in the window: resend once (VER-006), then a `needs_human` handoff saying what was
     expected.
   - Codes and links stay in a `VerificationSecret`. They are never logged, stored, put in a span,
     an event or the feed (VER-005). The feed says "Verified email for <company> (Workday)".
   - **Reading Gmail from the worker depends on #566 (NS-320).** The decision recorded there
     (2026-12-02, its ADR not yet written) keeps a long-lived, read-only Google sign-in, sealed
     with the vault key, so the worker reads Gmail on its own. #566 names the inbox loop and
     interview detection as its readers. This ADR asks that #566's ADR also allow the catcher, on
     the terms below. It adds no scope.
     - The read happens in the `submitApplication` activity on the `apply-browser` pool, because
       codes may not cross Temporal's history (VER-005). That pool renders untrusted pages, so
       the activity builds a Gmail client per window through a narrow read port: list and get
       for the window's sender domains and time only. No other code in that pool gets the token,
       and the browser never does.
     - Opening #566's token is not covered by the package's decision; #566's ADR sets its own
       rules. This ADR only says how the catcher uses the connection.
     - Until #566's ADR is accepted and its connection exists, or while Paul is disconnected,
       every verification step is a handoff. The run stops with `needs_human`, reason `account`,
       and the handoff says "Confirm your email for <host>, then press I'm done". Everything
       before it is still done.
     - A password reset can't be a handoff: Paul would pick a password in his own browser that
       the vault never learns. So without the connection a reset doesn't start: the tenant goes
       to `needs_human`. If Paul then resets it himself, the account is his, as in item 3's "I
       already have an account here".
5. **Consent** (ACC-008). The flow reads each notice on the sign-up page: its kind
   (`terms`, `privacy` or `marketing`, from the checkbox's own marker and a fixed word list) and
   its whole text. A notice behind a link is read by the driver on the tenant's own hosts only.
   A notice over `MAX_NOTICE_TEXT` (200,000 characters) stops with `needs_human`. It is never
   cut, since a cut text and its hash wouldn't be what Paul agreed to.
   - `decideConsent` decides. A marketing box is never ticked. An optional checkbox is never
     ticked, whatever its label says. Only a required one that code reads as terms or privacy is.
   - Under `auto`, each accepted notice is kept with `recordConsent`: its text, URL and SHA-256.
   - Under `ask_per_tenant`, the read-only visit before approval reads the sign-up page too and
     puts the notice's SHA-256 and URL in the package. That assumes the sign-up page and its
     notice can be read without pressing anything (open question 2). Where they can't, a
     `create` package under this policy stops at the notice with `needs_human`. The Queue shows a
     link to it, only when it is https on the tenant's host (`safeHref`). At sign-up a different
     hash stops with `needs_human`. Today `recordConsent` refuses every notice under this policy
     (`AskPaul`), so it gains a path that records one under the package's decision id, only when
     the notice's hash is the one the package pins.
   - A notice code can't classify, on a required checkbox, stops with `needs_human`. It is never
     ticked on a guess.
6. **A tag per tenant** (VER-007). The account email is
   `taggedAddress(email, tenantTag)`. The tag is kept in the existing `mail_tag` table, which
   already allows one tag per tenant (`tenant_key`, unique index `mail_tag_one_per_tenant`). It
   never changes, so the account stays reachable. Every package on that tenant uses it. The Gate accepts, besides what it accepts
   today, the tag of the tenant the stored package names, and only for that package. Mail to a
   tenant tag links to that tenant's newest open application, else to the confirm queue
   (INB-009's later steps).
7. **Challenges** (ACC-007, ADR-0003). A CAPTCHA, an SMS or phone check, or a security question
   on any account page is a handoff with reason `captcha`, `mfa` or `login`. It opens the exact
   page for Paul and is never solved.
   - **On the sign-up page**, Paul finishes the sign-up in his own browser. The password was
     sealed first, so the handoff card offers "Show the password Northstar made for this site"
     through ADR-0024's reveal, after a passkey check. Pre-fill never carries it. Paul types that
     password, so the vault stays right.
   - **After the handoff**, Paul's "I'm done" moves the tenant from `creating` or `verifying` to
     `active` (both moves exist in `nextAccountStatus`).
   - **What runs next.** The submission run ended at `needs_human` and its decision is spent.
     "I'm done" on an account handoff moves the application `needs_human` → `queued` by `user`,
     reason `account_ready`. That move doesn't exist today (`application-status.ts` allows
     `needs_human` only to `submitting`, `submitted` or `withdrawn`), so a later slice adds it,
     only under these limits, each with a test of the refusal:
     - The handoff was raised by an account step, before the application form was opened: the
       handoff records its stage (`account`), and only that stage allows the move.
     - Never after `outcome_unknown`, and never after a challenge on the application form. There
       the form may already have gone out, so a new round could submit twice (RES-006).
     - The move is keyed per handoff (`application:<id>:handoff:<handoffId>:requeue`), as
       `requeueTurnedDown` keys its own, so it happens once.

     Since the first claim never reached the form's submit, it sent nothing. The ledger's
     requisition check still stands for any claim that did. The pipeline files a new round, now `sign_in`, under a new package id,
     for a new approval. Nothing reuses the old decision or claim. The spent request stays
     approved in the Gate's records, but its run has ended: the relay signals only a waiting
     run, and `readPipelineWork` reads open rounds only for applications at
     `awaiting_approval`, so it is never picked up again.
8. **Mirror and reveal.** ADR-0010 item 3 and CRD-004 mirror every new password to Paul's
   password manager (1Password, Q-16). This ADR builds account creation before that mirror, so
   it amends item 3: until the mirror exists, Paul sees an account's password only through
   ADR-0024's reveal, after a passkey check. The mirror stays required, as its own later ticket.
9. **Guards.** A new `account_create` kill switch (on by default, like the others, shown under
   "Pause or resume") stops account creation and resets; sign-in to an existing account goes on.
   It needs `SUBSYSTEM_PATTERN` widened, a migration, in a later slice. A breaker per tenant host
   counts timeouts only, as `ats:<ats>` does. At most 3 new accounts a UTC day
   (`MAX_NEW_TENANTS_PER_DAY`), on top of APPLY-007's caps.
10. **Observability.** Spans `apply.account_step` hold the step name, the outcome and reason
    codes; never an email, password, code, link or notice text. Every status move writes the
    tenant's existing `tenant.account_changed` event. Its feed line changes: today it reads the
    tenant key ("Account on workday:acme: creating to active"). It becomes a fixed `feed.ts`
    template in plain words, never a `reason` string, with the company's name added at display
    time, as `readFeedNames` does ("Created your account on a careers site" · Acme).

## Alternatives considered
- **A separate `account_create` approval per tenant, before the package:** clearer on what Paul
  agrees to, but two taps for each new employer and a run split across two decisions. Rejected:
  the package approval can say the same thing in one line.
- **Create accounts before approval, at package time** (ACC-002's acceptance criterion reads that
  way): the form behind the wall could be read before Paul approves. Rejected: it sends Paul's
  details and accepts terms before any approval, which ADR-0002 forbids.
- **A model reads the account pages:** works on any platform, but account pages are where a
  password is typed. Rejected for plain per-platform flows from recordings.
- **Store session cookies between runs:** fewer sign-ins, but a cookie is a credential outside the
  vault. Rejected.
- **Let a policy create accounts:** fully hands-free, but a new account and accepted terms happen
  without Paul seeing that employer. Rejected for now; it can be its own ADR.

## Consequences
- + Once #566's connection exists, a new employer with no challenge takes one tap: the approval.
- − A handoff costs a second approval: the new `sign_in` round. Until #566 every new account
  hands off at verification, and a Workday package is `generic` (ADR-0034 item 9), so it never
  goes by policy. So today a new Workday employer is two approvals and a handoff.
- + Every account step runs under the package's decision. The vault checks that decision names
  this tenant, and the Gate's claim keys the run, so a retry never makes a second account.
- − Until #566's Gmail connection exists, each new account ends in a "confirm your email"
  handoff, and a failed sign-in can't reset by itself.
- − The application pages behind the wall are mapped after approval, from ADR-0034 item 6's
  approved value set. Paul approves values, not each field.
- − Until the mirror exists (ADR-0010 item 3), a password lives only in the vault. Losing the vault
  key means resetting each account by email.
- − ACC-006's "attempt sign-in first" becomes the registry plus Paul's "I already have an account
  here" mark.
- − Each platform needs a recorded page and upkeep when its markers change. iCIMS and Taleo each
  wait for their own recording.
- − ACC-002's acceptance criterion ("account created at `package_ready`") becomes "account created
  in the submission run". ACC-003's session reuse is limited to one run.
- We must keep:
  - a password sealed before it is typed into a site, at sign-up and at reset;
  - `create` decided by the Gate from storage, and a `sign_in` package that never creates;
  - vault openings bound to the package's tenant;
  - no account step outside a submission run;
  - no ticked optional or marketing box, and no cut notice;
  - no stored cookie.
- Open questions, each settled by a recording or by Paul:
  1. Workday's sender domains for verification mail, the hosts its links use, and its
     forgot-password markers.
  2. Whether Workday's sign-up page and its notices can be read without pressing anything.
  3. Whether a tenant's password should rotate on a schedule. Nothing here rotates one except a
     reset.
