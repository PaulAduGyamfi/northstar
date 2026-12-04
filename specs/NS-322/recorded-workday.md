# Workday account pages: recorded structure (2026-12-04, Paul approved in chat)

Recorded from one public Workday career site (`<tenant>.wd5.myworkdayjobs.com/<site>`), rendered in
headless Chromium. Every non-GET was aborted; the only one asked for was the job-list search
(`POST /wday/cxs/<tenant>/<site>/jobs`). Nothing was typed. Pressed only in-page buttons that open views:
`utilityButtonSignIn`, `SignInWithEmailButton`, `forgotPasswordLink`, `createAccountLink`.
Hosts the page needs: the tenant's host and `wd5.myworkday.com` (its app code); `wd5.myworkdaycdn.com`,
`paradox-tp.myworkdaycdn.com` and Google Tag Manager were blocked, and the views still rendered.

All views open in one `role="dialog"` on the same URL (no navigation). Markers are `data-automation-id`.

## Sign-in, choice first (`signInContent`)
- `GoogleSignInButton`, `LinkedInSignInButton` (third-party sign-in: out of scope, ACC-010)
- `SignInWithEmailButton` -> the email form

## Sign-in with email (form `signInFormo`)
- `email` input type=text, autocomplete=email, aria-required=true (wrapper `formField-email`)
- `password` input type=password, autocomplete=current-password, aria-required=true (`formField-password`)
- `noCaptchaWrapper` (empty: no CAPTCHA shown)
- submit: `click_filter` div role=button tabindex=0 aria-label="Submit" is the visible target;
  `signInSubmitButton` button type=submit is aria-hidden=true tabindex=-2 (the driver's `hidden_submit`
  rule would refuse it, so the flow must press `click_filter` itself)
- `createAccountLink`, `forgotPasswordLink` (buttons)
- honeypot: `beecatcher` input name=website ("for robots only"): must never be filled

## Forgot password (same form id `signInFormo`)
- `email` only
- submit: `click_filter` aria-label="Reset Password"; hidden `resetPasswordButton` type=submit
- `signInLink`, `createAccountLink`; honeypot `beecatcher`

## Create account (same form id)
- `passwordRulesList` + `richText` (the password rules, text on the page)
- `email`; `password` and `verifyPassword` type=password, autocomplete=new-password, required
- notice: `richText` (aria-hidden, tabindex -1) with links to the company's terms and privacy pages
  on the company's own site; `createAccountExpandButton` "Read More" expands it. The notice text is
  in the DOM without pressing anything (ADR-0039 open question 2: yes, readable).
- `createAccountCheckbox` checkbox ("I agree"), no aria-required shown
- submit: `click_filter` aria-label="Create Account"; hidden `createAccountSubmitButton`
- `signInLink`, `forgotPasswordLink`; honeypot `beecatcher`

## Still open
- Verification email sender domains and link hosts (ADR-0039 open question 1, part): need an email,
  not visible from the pages.
- Ids (`input-12`, uuid names) change per render: never markers.
