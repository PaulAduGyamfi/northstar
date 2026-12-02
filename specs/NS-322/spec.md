# NS-322: Create and sign in to accounts on Workday-style career sites

Status: draft (slice 1: the ADR)
Requirements: ACC-001…008, VER-001…007, CRD-002…005, APPLY-002, APPLY-006
Rules that apply: ADR-0039 (this slice, Proposed), ADR-0002, ADR-0003, ADR-0010, ADR-0014,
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
1. Package `account` part, the `new_account` policy condition, the per-tenant tag and the Gate's
   check of it (`packages/domain`, `packages/db`).
2. A recorded Workday sign-up and sign-in page (structure only), and `accounts/workday.ts` with
   its marker tests.
3. The account steps in `submitApplication`, with crash and repeat tests.
4. Verification through the catcher (a handoff until #566's connection exists), and password
   reset. Blocked by NS-320 (#566) for the automatic part.

## Acceptance criteria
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
1. Workday's verification sender domains and forgot-password markers (ADR-0039 open question 1):
   from a recording.
2. ADR number: 0035 to 0038 are used on other open branches (ns-319, #583, ns-328-s4a), so this
   one is 0039.
