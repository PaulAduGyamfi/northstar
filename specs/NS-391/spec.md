# NS-391: Apply on Oracle Recruiting Cloud sites

Issue: #817. Parent: #794 (NS-374).
Requirements: APPLY-001…007, ACC-001/006/008, VER-001…006. ADRs: ADR-0002, ADR-0003, ADR-0034,
ADR-0039, ADR-0040.

## Why

Paul wants Northstar to apply on its own to jobs on Oracle Recruiting Cloud ("Candidate
Experience") sites. His example is an American Express posting on
`egug.fa.us2.oraclecloud.com`. Today these jobs end as "needs your hands": the page is an Oracle
JET (Redwood) app, and the general filler finds no form in it.

Paul's decisions (2026-12-10, recorded on #794):

- **Recording:** one recording of the Amex posting, structure only, never a submission.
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
   - Blocked on a host: the page loads its app code from `static.oracle.com`, which this
     environment doesn't allow yet (asked 2026-12-10).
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

## Slice 2 acceptance

- `oracleTenantOf("https://egug.fa.us2.oraclecloud.com/hcmUI/CandidateExperience/en/sites/CX_1/job/26014650")`
  gives `{ tenantKey: "oracle:egug", siteUrl: "https://egug.fa.us2.oraclecloud.com/hcmUI/CandidateExperience/en/sites/CX_1/" }`.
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
