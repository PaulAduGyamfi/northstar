# NS-391: Apply on Oracle Recruiting Cloud sites

Issue: #817. Parent: #794 (NS-374).
Requirements: APPLY-001…007, ACC-001/006/008, VER-001…006. ADRs: ADR-0002, ADR-0003, ADR-0034,
ADR-0039, ADR-0040.

## Why

Paul wants Northstar to apply on its own to jobs on Oracle Recruiting Cloud ("Candidate
Experience") sites. His example posting is on #817. Today these jobs end as "needs your hands": the page is an Oracle
JET (Redwood) app, and the general filler finds no form in it.

Paul's decisions (2026-12-10, recorded on #794):

- **Recording:** one recording of his example posting, structure only, never a submission.
- **Email code:** read through his connected Gmail, through the `VerificationPort` (NS-322 slice 5b).
- **Terms:** accept required terms only.
- **Approval:** the first application on each site still waits for his OK in To approve.

## Slices

1. **Recording** (`specs/NS-391/recorded-oracle.md`).
   - Each view's structure is kept as plain descriptors, as NS-322 did for Workday: tags, roles,
     types, `aria-*` and `data-*` markers and labels, never the posting's text.
   - Every non-GET request is aborted, and nothing is typed. Agreed with the orchestrator: no
     email is entered into the site, because that would make Oracle send a real code email.
   - The recording goes up to the email page. How the code step and the form pages are recorded
     is Paul's call.
   - Done for the posting and the email page (`recorded-oracle.md`); `static.oracle.com` was
     allowed for it on 2026-12-10.
   - Paul then chose to go further (2026-12-10): the recorder typed his email and he gave the
     code, then his details and answers in the session, never kept in a file. Every page up to
     the last is recorded; Submit was never pressed.
2. **Tenant parser and terms.**
   - `oracleTenantOf` (`packages/domain`, plain code, no request) reads
     `<tenant>.fa.<region>.oraclecloud.com` links on the `/hcmUI/CandidateExperience/` path as
     `oracle:<tenant>`.
   - `termsFor` names these sites as source `oracle`. Their terms stay `public-feed`: a careers
     page read at Paul's request.
   - `oracle` is not added to `DETERMINISTIC_ADAPTER_ATS`: it reads as `generic` (fails closed)
     until a recorded adapter exists.
3. **Driver.** Behind `adapter:oracle` and the per-host breaker. It reads only the views the
   recording shows and uses the `VerificationPort` for the email code. Anything it can't read is
   refused, as the Greenhouse driver does. A CAPTCHA or any other check stays a handoff
   (ADR-0003).
4. **Package producer** through the Gate. The first application per site waits for Paul.

Each slice is its own PR. Slices 3 and 4 need the recording first. Any migration is asked for
first.

## Slice 3, split (agent ns-391-driver, 2026-12-10)

The gateway today fills one page and presses one submit (`submitGeneric`). Oracle's form is an
email step, a code step and four sections, each saved to the site by its own Next. So slice 3 is
cut in four, each its own PR:

- **3a. Reader and picker.** Plain code, no caller: `collectOracleView` reads the page in the
  browser, `checkOracleView` says which recorded view it is (`email`, `code`, or a `section`,
  `last` when it shows Submit) and refuses anything else, and `oracleChooseRow` clicks the one
  `role="row"` whose words are exactly the value in a `cx-select-input` combobox's own list.
  Synthetic fixtures only, built from `recorded-oracle.md`.
- **3b. The email and code steps** over `VerificationPort` (`sign_in`), with the terms notice
  decided by `decideConsent` and kept by `recordConsent` before its box is ticked. The honeypot is
  never touched. Built as `runOracleSignIn` (the order, over ports) and `createOracleSite`
  (the page). The caller (3d) registers the site as tenant `oracle:<tenant>` under the package's
  email, since `recordConsent` keeps a notice against a registered tenant, and binds the sender
  domains from the job's company.
  The registry comes first, as for every account step: a site not registered, one Paul marked his
  own, one registered under another address, or one that needs him or is locked is never touched.
  A first code sign-in makes a candidate profile on the site but no password and nothing in the
  vault, so it isn't counted as creating an account (`account_create` and the 3-a-day limit stay
  Workday's); decided without Paul, recorded on the PR.
- **3c. The sections**, filled from the approved package, each read back before its Next, stopping
  before Submit on anything unapproved.
  Built as `planOracleSection` (which value, if any, each field takes) and `fillOracleSections`
  over `createOracleSite`'s section methods. The package shape is agent 6's slice 4: values come
  from its `laterPageValues` and the `oracle.signature`. An employer question's setting is decided
  by a `KeyForQuestion` port the worker binds to the pipeline's factual rule (the gateway can't
  depend on `packages/profile`). "Preferred Full Name" takes Paul's full name; the title, the phone
  country code, the address boxes and diversity questions take nothing yet, so a form that requires
  them stops before Submit (decided without Paul: no approved value covers them).
  Oracle keeps a returning applicant's answers and saved items (Education and other tiles, a
  preselected title). None is in the package Paul approved, so an answer the site kept on a field
  the plan doesn't fill, or a tile block holding saved items, stops the run before Submit
  (`unapproved_on_site`) for Paul to check on the site. Decided without Paul as the safe default,
  and asked of him through the orchestrator: whether saved tiles, his own data already on the
  site, may count as approved.
- **3d. Wiring** into `submitGeneric` behind `adapter:oracle` and the per-host breaker.
  Split in two. 3d-1 (gateway): `driveOracle` after the claim and the press record, the driver's
  `oracleSite` (also through `deferredGenericDriver`), `createOracleSite`'s `submit` (once, on the
  last section, after re-reading it), `adapter:oracle` through `genericExtraSwitches`, and the
  optional `oracleSteps` port; unbound, `OracleNotBuilt` as before. 3d-2 (worker): binding
  `oracleSteps` to the registry (`registerTenant` under the package's email, then
  `readAccountTenant`), the company's own domains (`readCompanyDomains`), the consent policy and
  `recordConsent`, the verification port, and `keyForQuestion` to the pipeline's factual rule.
  Decided without Paul: every Oracle ending is a `form`-stage handoff (no account is made, so
  "My account is ready" has nothing to finish), a sign-in stop reads as `account`, and what the
  site kept from an earlier application reads as `form_changed`.
  3d-2 as built: `dbOracleSteps` (gateway) and `oracleStepsPorts` (worker), bound only while the
  stored Google reads are set up; the code's wait capped to the run's time left. Until slice 4b
  binds the pipeline's question rule, `keyForQuestion` answers nothing, so a required employer
  question stops before Submit (decided without Paul: the safe default).

Paul's decisions for 3b–4 (2026-12-10, relayed by the orchestrator and recorded on #817), all the
recommended options:

1. **Approve known parts.** The package is built from the recorded fixed fields plus answers from
   his canon and settings only. A required question it can't answer stops before Submit as a
   handoff; the draft stays on the site.
2. **Code sender.** The code email comes from the employer's own mail domain (his example's came
   from a subdomain of the employer's domain, not an Oracle one). The verification window takes
   the company domains Paul entered (`readCompanyDomains`), their subdomains matching too. With
   none entered, the code step is a handoff. Fixtures use synthetic domains.
3. **Employer Yes/No questions.** Only what the canon matches (work authorization, sponsorship,
   worked here before, and NS-397's eligibility fields) is answered; any other required question
   stops before Submit.
4. **E-signature.** To approve shows "Signs the statement with your name: <name>". A policy never
   approves it.
5. **Postal address.** Added to his contact details in Settings: a migration, taken in the db lane
   after the agents ahead of it. Everything else is built first.
   Built (migration 0145): kept as its own `profile_address` beside the contact details rather
   than inside `ContactDetails`, so no stored package or its hash changes (a decision made
   without Paul). Settings → "Your contact details" has a second card for it.
   Acceptance: the address (country, street, optional second line, city, state, postal code,
   optional county) is stored append-only, newest current, the same address storing nothing; a
   bad field is refused by name only, in code and by the database's CHECKs; `profile.address_set`
   carries the row id only and no span or error holds the address; the API's
   `GET`/`POST /settings/address` are session only; a failed read of it leaves the contact form
   usable.

## Slice 2 acceptance

- `oracleTenantOf("https://acme.fa.us2.oraclecloud.com/hcmUI/CandidateExperience/en/sites/CX_1/job/1001")`
  gives `{ tenantKey: "oracle:acme", siteUrl: "https://acme.fa.us2.oraclecloud.com/hcmUI/CandidateExperience/en/sites/CX_1/" }`.
- It answers `null` for:
  - plain http, another port, a user name or password in the link;
  - a host that isn't exactly `<tenant>.fa.<region>.oraclecloud.com`;
  - a tenant label with a leading, trailing or doubled hyphen, or over 63 characters;
  - a path outside `/hcmUI/CandidateExperience/`;
  - a link over 2,000 characters.
- `termsFor` answers `{ source: "oracle", terms: "public-feed" }` for such a host, and the
  prohibited sites still win.
- `adapterKindOf("oracle")` is `generic`.
- No migration.

## Open questions

1. Decided: recorded with Paul's own details up to the last page, Submit never pressed. Still
   unseen: Education's add form, the confirmation page and the code email's sender domain.
2. Whether other employers use another host shape (such as `….fa.ocs.oraclecloud.com`). Until one
   is seen, such links read as no Oracle site and fail closed to the general filler.

## Slice 4, split (agent ns-391-producer, 2026-12-10)

The package Paul approves for an Oracle job. Nothing on the site is read before approval: a
section is behind the emailed code, and pressing the email step's Next sends a real email. So the
package is built from the recording's fixed steps and Paul's stored data alone (decision 1).

The shape, proposed to agent 8 through the orchestrator (no migration):

- An Oracle package is a `GenericApplicationPackage` (`ats: "generic"`), stored in
  `generic_application_package` and filed by `requestGenericPackageApproval`, so To approve,
  `readDecisionPackage` and `submitGeneric` reach it by their own paths.
- It carries one optional part, `oracle: { tenantKey, signature }`. Like `account`, a package
  without it hashes as before. `signature` is the name the last page's `fullName` takes (the
  e-signature); it is never in `laterPageValues`, so nothing else can type it.
- `firstPage` is the recorded email step: `primary-email` takes `contact:email`. With the
  `oracle` part, a package is application-shaped only when `laterPageValues` give Paul's first
  name, last name and the resume.
- `laterPageValues` hold what sections 1–4 may take. The producer lists Paul's first and last
  name, phone and the resume (never his full name: that is the signature's alone). The settings
  section 3 asks (work authorization, sponsorship, the NS-397 eligibility answers, worked here
  before for this company) need his tick in To approve (NS-162 slice 3, ADR-0034 item 6), and the
  Gate keeps them to `oracleSettingAllowed`. The postal address joins with agent 8's migration.
  Section 3's questions map to a key only through the canon at fill time; a required question
  that takes nothing stops before Submit.

Cut in two PRs:

- **4a. Shape, Gate, refusal and producer.**
  - `packages/domain`: the `oracle` part and its shape rule.
  - The Gate re-derives it: the tenant from `oracleTenantOf(applyUrl)` (the apply URL on one of
    the job's own sources), the signature from Paul's stored first and last name. Every value is
    resolved again from storage and counts `new`, so no policy approves it.
  - `submitGeneric` refuses a package with an `oracle` part right after the Gate, before any
    claim (`OracleNotBuilt`), until slice 3d drives it: the general driver would otherwise type
    the email and press Next.
  - `prepareOraclePackage` (`packages/pipeline`, plain code over ports): with Paul's contact and
    the job's tailored PDF stored, it builds the package and files it in the producer's round
    (`fileRound`); otherwise `package.needs_human` with `no_contact` or `no_resume_file`.
- **4b. Routing and wording.**
  - `preparableKind` answers `oracle` for a job with no ATS source whose source
    `oracleTenantOf` reads (never `generic`), and the job pipeline builds it on the `pipeline`
    pool (no browser: nothing is read).
  - To approve names the site and says "Signs the statement with your name: <name>".

Done when: an Oracle job's package waits in To approve with the signature shown, no policy can
approve it, and an approved one sends nothing (`OracleNotBuilt`) until 3d.

## End-to-end check in a real browser (agent 7, 2026-12-10)

Goal: show in a real Chromium that an approved Oracle package goes from the worker's submission
activity, through the Apply Gateway, to one Submit press, and that what slice 3c stops on still
stops before Submit there.

- `apps/worker/src/oracle-e2e.test.ts`. The run has no live site. It uses the real
  `submitApplication`, `dbPorts`, `browserPorts`, `launchGenericDriver` (with its checking proxy
  and WebRTC check), `dbOracleSteps`, `genericAddressChecks` and the stored package, Gate and
  ledger on PGlite.
- The site is synthetic: `apps/worker/src/test/oracle-site.ts`, built from
  `recorded-oracle.md`'s structure, with an invented company and `example.com` addresses.
  - It shows the cookie banner, the email step, the terms notice, the six-box code step, the
    sections and Submit.
  - Like the gateway's own slice 3c walk, its sections are a reduced subset of the recording: no
    title pills, address or phone country boxes. One walk keeps the recorded required "Preferred
    Full Name".
  - The phone box reformats what is typed, as recorded. The exact format wasn't recorded, so
    the stub regroups the digits.
  - It is served through `context.route`, which aborts every other host. The page asks for one
    stylesheet from Oracle's static host, as the real page does, and the test checks that this
    is the only other host asked for.
  - Submit posts every value typed on the way, so the test checks what would have been sent.
- The emailed code comes from a fake `VerificationPort`. The worker's own port reads Paul's
  Gmail.
- `keyForQuestion` answers nothing until 4b binds the pipeline's rule.
- The gateway's spans are captured (`@opentelemetry/sdk-trace-base`, now a worker dev
  dependency at the gateway's own version), so a stop is checked by its real reason.
- Cases:
  - With no phone, a plain walk presses Submit once and ends as a `no_confirmation` handoff
    (sections `ready_to_submit`). The application is at `needs_human`, with no proof stored.
  - The values sent are the package's email, the first and last name, the signature "Test
    Person" and an empty honeypot.
  - The same approval run again presses nothing more and answers the same handoff, replayed.
  - A required employer question stops before Submit with `unmapped_required` on that question
    alone.
  - The recorded required "Preferred Full Name" stops before Submit with `unmapped_required` on
    `namInformation15`.
  - A saved tile stops before Submit with `form_changed` (sections `unapproved_on_site`).
  - A typed phone stops before Submit with `form_changed` (sections `unknown`). This pins the gap
    below.
- Like the beta test, it fails rather than skips in CI without Chromium.

Decisions made without Paul (Paul, relayed 2026-12-10: "give all agents my yes to everything that
needs my approval"):
- `@opentelemetry/sdk-trace-base@2.12.1` is a worker dev dependency, used by tests only. It was
  already in the lock file through `packages/gateways`. It lets the test tell a saved tile apart
  from a page the reader doesn't know, which share `form_changed`.
- The phone gap is pinned, not fixed. The fix needs the real reformatted value, and a fix
  written against a made-up format would prove nothing.

Remaining:
- **The phone gap.** `createOracleSite`'s `type()` and `holds()` read the phone box back
  character for character. The recorded box reformats what is typed, so on the real site a
  package carrying Paul's phone stops in the first section as `form_changed`. No application is
  sent, though the email step's code email has already gone out.
  - Fixing it needs one recording of what the box shows after a phone is typed, then a read-back
    of the phone by its digits.
  - The plain walk carries no phone until then.
- **The sections the stub leaves out.** The recorded section 1 also has required "Preferred Full
  Name" and address boxes, which no package fills today. So a real Oracle form stops before
  Submit (as the `preferred` case shows) until a slice fills them.
- **After 4b.** Once 4b binds `keyForQuestion`, add a walk where Paul's ticked setting answers
  the question.
