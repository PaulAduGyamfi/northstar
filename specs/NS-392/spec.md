# NS-392: Account creation on an Avature careers site

Status: decided 2026-12-10. No Avature driver. This site follows NS-393 (#819).
Requirements: APPLY-001, APPLY-003, ACC-001, ACC-006, ACC-008
Rules that apply: ADR-0003 (no evasion), ADR-0039 (account steps), ADR-0034 (general filler),
`.claude/rules/gateways.md`, `.claude/rules/tests.md`

## Why
The proposed flow (2026-12-10, #818, parent #794) would handle a careers site that runs on
Avature. Its Apply button opens `/en_US/careers/Login?jobId=<id>`, which needs an account.
The original plan had three constraints.
- Record the pages once, structure only, and never submit anything.
- Northstar may create the account with the applicant's email, through the account-step engine's rules
  (`runAccountSteps`, ADR-0039): required terms only, never marketing, and the email code read
  through their connected Gmail.
- The first application on each site still requires the applicant's approval.

## Behavior (planned slices)
1. Record the login, sign-up, verification and application pages as synthetic fixtures
   (`specs/NS-392/recorded-avature.md`), as `specs/NS-322/recorded-workday.md` did for Workday.
2. Recognize Avature views as `checkWorkdayView` recognizes Workday's, and add an `accountTenantOf`
   case for `avature:<host>`.
3. Bind the account steps to an Avature site module.
4. Add the form driver behind `adapter:avature`.

## Slice 1: the recording (2026-12-10)
Headless Chromium as the worker runs it (Playwright's bundled build, no stealth or changed user
agent). Every non-GET was aborted, every host but `apply.deloitte.com` was aborted, nothing was
typed and nothing was pressed.

| Page | Answer |
|---|---|
| `/en_US/careers/Login?jobId=<id>` | `406`, title "Request not processed", no form |
| `/en_US/careers/InviteToApply?jobId=<id>` | `406`, title "Request not processed", no form |

Both pages refuse a plain headless browser before any content loads. The page asked for nothing
else. The refusal comes from the site's own firewall, not from Avature's forms, so no form, login
or notice structure could be recorded.

Getting past it would mean making the browser look like something it isn't (a changed user agent,
a stealth plugin, a headed browser faked on a server). ADR-0003 and AGENTS.md ("No evasion")
forbid that. The general filler's and every driver's browser is the same headless Chromium, so
slices 2–4 would meet the same refusal on every submission, and nothing here can work as planned.
Northstar stopped here and asked Paul (NS-396, #832, `needs:paul`).

## Paul's decision (2026-12-10)
The decision on #832 and #818 was "Prepare, I click". This Avature site follows the
same by-hand flow as the other sign-in sites in NS-393 (#819).
- Northstar tailors the resume and prepares the answers.
- The "Finish it yourself" card links to the posting.
- The extension fills the form in Paul's own browser, and he presses Submit.

Nothing tries to get past the site's firewall (ADR-0003). The site joins NS-393's
fill-in-your-browser work, so slices 2–4 above are not built. This ticket ends with this spec.

## Acceptance criteria
- [x] The recording tried each page once, GET only, and stored nothing from the site in the repo.
- [x] Decision recorded (#832). No Avature driver. The site goes to NS-393 (#819).

## Failure modes
Today a job saved from this site has no ATS Northstar knows. The general filler
would read its page and get the same `406`, which its read already reports as a form it can't read
(`not_a_form` or `page_challenge`), so the application stops visibly for Paul's hands.

## Observability
No change.

## Out of scope
Any way past the site's refusal of automated browsers (ADR-0003).

## Open questions
None left: Paul answered them on #832. If another Avature employer's site allows a headless
browser, slices 2–4 could come back as a new ticket.
