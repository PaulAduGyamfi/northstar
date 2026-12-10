# NS-392: Apply on Deloitte's Avature site, making the account under Paul's rules

Status: blocked at slice 1 (see "Slice 1: the recording")
Requirements: APPLY-001, APPLY-003, ACC-001, ACC-006, ACC-008
Rules that apply: ADR-0003 (no evasion), ADR-0039 (account steps), ADR-0034 (general filler),
`.claude/rules/gateways.md`, `.claude/rules/tests.md`

## Why
Paul (2026-12-10, #818, parent #794) wants Northstar to apply on its own on Deloitte's careers
site, which runs on Avature. His example job page is
`https://apply.deloitte.com/en_US/careers/InviteToApply?jobId=350555`. Its Apply button opens
`/en_US/careers/Login?jobId=…`, which needs an account. His decisions:
- Record the pages once, structure only, and never submit anything.
- Northstar may make the account under his email, through the account-step engine's rules
  (`runAccountSteps`, ADR-0039): required terms only, never marketing, and the email code read
  through his connected Gmail.
- The first application on each site still waits for his OK.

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
| `/en_US/careers/Login?jobId=350555` | `406`, title "Request not processed", no form |
| `/en_US/careers/InviteToApply?jobId=350555` | `406`, title "Request not processed", no form |

Both pages refuse a plain headless browser before any content loads. The page asked for nothing
else. The refusal comes from the site's own firewall, not from Avature's forms, so no form, login
or notice structure could be recorded.

Getting past it would mean making the browser look like something it isn't (a changed user agent,
a stealth plugin, a headed browser faked on a server). ADR-0003 and AGENTS.md ("No evasion")
forbid that. The general filler's and every driver's browser is the same headless Chromium, so
slices 2–4 would meet the same refusal on every submission, and nothing here can work as planned.
Northstar stops here and asks Paul (NS-494, #832, `needs:paul`).

## Acceptance criteria
- [x] The recording tried each page once, GET only, and stored nothing from the site in the repo.
- [ ] Slices 2–4: blocked until Paul decides (open questions).

## Failure modes
None built. Today a Deloitte job saved in Northstar has no ATS Northstar knows; the general filler
would read its page and get the same `406`, which its read already reports as a form it can't read
(`not_a_form` or `page_challenge`), so the application stops visibly for Paul's hands.

## Observability
No change.

## Out of scope
Any way past the site's refusal of automated browsers (ADR-0003).

## Open questions (for Paul)
1. Does Deloitte allow automated applications at all? Its refusal of a headless browser says no,
   for now. If the site offers an approved path (an API, a partner programme), Northstar could use
   that instead.
2. Otherwise Deloitte's applications stay "Needs your hands": Northstar prepares the answers and
   resume for approval, and Paul applies with the extension's Pre-fill. Is that acceptable for
   Deloitte?
3. Other Avature employers may not block a headless browser. Should slice 2 be built against
   another Avature site Paul names, and Deloitte left as a handoff?
