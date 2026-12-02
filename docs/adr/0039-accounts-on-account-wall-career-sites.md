# ADR-0039 — Accounts on account-wall career sites: created and signed in under the package's approval

**Status:** Proposed · **Date:** 2026-12-02 · **Amends:** ADR-0034 item 8 ("this ADR adds no
sign-in")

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
   - The Queue words it: "Northstar will create an account on <host> with your name, email and
     phone, and accept its candidate terms." The password is never part of the package or its
     hash.
   - A package with `create` never goes by policy. `evaluatePolicies` gains a `new_account`
     condition that fails it. Creating an account leaves a lasting record on a third party's site
     and accepts its terms, so Paul taps once per new employer. A package that only signs in may
     go by policy under the usual conditions. Under ADR-0034 item 9, a generic package still
     never does.
2. **Account steps are deterministic, per platform.** `packages/gateways/src/apply/accounts/`
   holds one flow per platform: `workday.ts` first. Each flow finds the sign-up, sign-in,
   verify and forgot-password pages and their fields by the platform's own stable markers. For
   Workday those are its `data-automation-id` attributes. The markers are written from a recorded
   page, structure only, as NS-142 did, and checked by a test. No model reads these pages. The
   application pages behind the account use ADR-0034's filler (or a known adapter later), under
   its rules. The flow stays on the tenant's exact host and ADR-0034 item 7's derived hosts.
3. **Order inside the run, safe to repeat** (ACC-002/003/005/006). After the Gate check, the
   re-hash and the claim:
   - **Registry first.** `registerTenant`, then read the tenant's status.
   - **`active`:** sign in.
   - **`none`:** `beginAccountCreation`. Only the caller it returns `creating` to creates.
     `AlreadyStarted` waits like `InProgress`; it never creates a second account.
   - **Create:** generate the password and seal it with `storeTenantPassword` *before* the
     sign-up form is sent, so a crash after sending never loses it. Then fill the sign-up page,
     handle consent (item 5), press its one submit (NS-255's rules), move the tenant to
     `verifying`, verify the email (item 4), then move it to `active`.
   - **`creating` or `verifying` left by a crashed run:** try signing in with the stored password
     before anything else. Never create again.
   - **Sign-in fails:** reset the password once (forgot-password, item 4), seal the new password,
     sign in again. Still failing moves the tenant to `needs_human`.
   - **The site says the account is locked:** move the tenant to `locked`, which is
     `needs_human`. Nothing retries a locked account.
   - Every vault opening passes the package's decision id and a purpose code: `account_create`,
     `sign_in` or `password_reset`. `vault_access` records each one (CRD-003). The `vault` kill
     switch (CRD-005) stops every sign-in at once.
   - The session lives only in that run's browser context. Cookies are never stored, so every run
     signs in again. ACC-003's "session reuse while valid" is limited to one run.
4. **Verification email through the catcher.** A step that expects an email opens a verification
   window (`buildWindow`: the tenant, the purpose, the platform's sender domains from a fixed
   table, 10 minutes) and runs `pollWindow` over the stored catcher.
   - Codes are typed only into the field the flow names. A link is opened only when `checkLink`
     accepts its host: the tenant's exact host. It opens in the same context, on the same hosts.
   - No email in the window: resend once (VER-006), then a `needs_human` handoff saying what was
     expected.
   - Codes and links stay in a `VerificationSecret`. They are never logged, stored, put in a span,
     an event or the feed (VER-005). The feed says "Verified email for <company> (Workday)".
   - **Reading Gmail from the worker depends on #566 (NS-320).** Paul decided on 2026-12-02 to
     keep a long-lived, read-only Google sign-in, sealed with the vault key, so the worker reads
     Gmail on its own. #566's ADR amends ADR-0014 and ADR-0026 for that. The catcher uses that
     connection only to read a window's mail. It never holds the token itself, and it adds no
     scope. Until #566's ADR is accepted and its connection exists, or while Paul is
     disconnected, every verification step is a handoff: the run stops with `needs_human`,
     reason `account`, and the handoff says "Confirm your email for <host>, then press I'm
     done". Everything before it is still done.
5. **Consent** (ACC-008). The flow reads each notice on the sign-up page: its kind
   (`terms`, `privacy` or `marketing`, from the checkbox's own marker and a fixed word list) and
   its text, cut to 20,000 characters.
   - `decideConsent` decides. A marketing box is never ticked. An optional checkbox is never
     ticked, whatever its label says. Only a required one that code reads as terms or privacy is.
   - Under `auto`, each accepted notice is kept with `recordConsent`: its text, URL and SHA-256.
   - Under `ask_per_tenant`, the read-only visit before approval reads the sign-up page too (it
     is outside the wall) and puts the notice's SHA-256 and URL in the package. The Queue shows a
     link to it. At sign-up a different hash stops with `needs_human`.
   - A notice code can't classify, on a required checkbox, stops with `needs_human`. It is never
     ticked on a guess.
6. **A tag per tenant** (VER-007). The account email is
   `taggedAddress(email, tenantTag)`, with a tag kept on the tenant row once assigned
   (`employer_tenant`, a new append-only `tenant_tag`). It never changes, so the account stays
   reachable. Every package on that tenant uses it. The Gate accepts, besides what it accepts
   today, the tag of the tenant the stored package names, and only for that package. Mail to a
   tenant tag links to that tenant's newest open application, else to the confirm queue
   (INB-009's later steps).
7. **Challenges** (ACC-007, ADR-0003). A CAPTCHA, an SMS or phone check, or a security question
   on any account page is a handoff with reason `captcha`, `mfa` or `login`. It opens the exact
   page for Paul and is never solved. After Paul finishes it, his "I'm done" moves the tenant to
   `active` only when it was `verifying`. The next run signs in.
8. **Mirror and reveal.** CRD-004's mirror to 1Password (Q-16) is not built. Until it is, Paul
   sees an account's password only through ADR-0024's reveal, after a passkey check.
9. **Guards.** A new `account_create` kill switch (on by default, like the others, shown under
   "Pause or resume") stops account creation and resets; sign-in to an existing account goes on.
   A breaker per tenant host counts timeouts only, as `ats:<ats>` does. A tenant can't be created
   on more than 3 new tenants a UTC day (`MAX_NEW_TENANTS_PER_DAY`), on top of APPLY-007's caps.
10. **Observability.** Spans `apply.account_step` hold the step name, the outcome and reason
    codes; never an email, password, code, link or notice text. Every status move writes the
    tenant's existing account event, with a fixed-word feed line ("Created your account on
    Acme's careers site").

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
- + On a new employer, Paul taps once. Once #566's connection exists, nothing else is his unless a
  challenge shows.
- + Every account step runs under a decision the vault and the Gate already check, keyed by the
  package's claim, so a retry never makes a second account.
- − Until #566's Gmail connection exists, each new account ends in a "confirm your email"
  handoff, and so does each reset.
- − The application pages behind the wall are mapped after approval, from ADR-0034 item 6's
  approved value set. Paul approves values, not each field.
- − Each platform needs a recorded page and upkeep when its markers change. iCIMS and Taleo each
  wait for their own recording.
- − ACC-002's acceptance criterion ("account created at `package_ready`") becomes "account created
  in the submission run". ACC-003's session reuse is limited to one run.
- We must keep: the password sealed before the sign-up is sent; no account step outside a
  submission run; no ticked optional or marketing box; no stored cookie.

## Open questions
1. Workday's sender domains for verification mail and its forgot-password markers: read from a
   recording, not assumed here.
2. Whether a tenant's password should rotate on a schedule. Nothing here rotates one except a
   reset.
