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
