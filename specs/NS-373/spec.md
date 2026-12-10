# NS-373: Fill Ashby applications on the page Ashby builds without a form

Status: slice 1 (recording) built; slice 2 (the form-less driver) waits on the open questions
Requirements: APPLY-002, APPLY-006, APPLY-007
Rules that apply: ADR-0002, ADR-0003, ADR-0028, `.claude/rules/gateways.md`, NS-142 slice 3's
recording limits (`specs/NS-142/recorded-3.md`)
Parent: #493 (issue #793)

## Why

Ashby boards are common among the companies Paul watches. Today every Ashby application is
"Finish it yourself": Ashby's application page has no `<form>` element, so the driver finds no
form and hands off (NS-142 slice 3). The goal is to fill and send Ashby applications honestly,
the way NS-316 did for Greenhouse's current board.

Paul's decisions ("Recommended", 2026-12-10):

1. One more read-only recording of one public Ashby application page, under slice 3's limits.
2. The confirmation marker stays hand-written, so a send Northstar can't confirm becomes
   "Finish it yourself".
3. He accepts the risk that Ashby's invisible reCAPTCHA refuses a send; nothing ever solves or
   hides from it (ADR-0003).

## Slice 1: the recording (this change)

`record-ashby.mjs` loaded one public posting on Ashby's own board, once, in Chromium:

- GET only to `jobs.ashbyhq.com`, `cdn.ashbyprd.com` and `app.ashbyhq.com`. The only POSTs let
  through were the page's two read-only GraphQL queries slice 3 allowed (`ApiJobPosting`,
  `ApiOrganizationFromHostedJobsPageName`, each a `query` document). Everything else was aborted
  and logged: `www.ashbyhq.com`, `www.recaptcha.net` and the `ApiAutocompleteGeoLocation` query.
- Nothing was typed, clicked or pressed. No dropdown was opened.
- Kept: structure only. Tags, types, roles, `aria-*` flags, `tabindex`, only Ashby's own
  `ashby-application-form-*` classes, button words only from a fixed list. Every name, id and
  label in the fixture is synthetic; option checkboxes Ashby names by their visible words are
  renamed "Option A…".

What it shows (`RECORDED.ashby2026`, `src/apply/test/recorded.ts`):

- Still no `<form>`, so the driver still hands off (pinned by a test).
- The fields sit in `div#form` (role `tabpanel`) → `.ashby-application-form-container` →
  `.ashby-application-form-section-container` → `.ashby-application-form-field-entry`, each entry
  carrying `data-field-path`.
- One "Submit Application" button with no `type`, class `ashby-application-form-submit-button`,
  inside `#form` but outside the form container.
- `_systemfield_name` and `_systemfield_email` by name; `_systemfield_resume` by id only (a file
  input with `tabindex=-1` behind a dropzone button).
- Yes/No questions are two `aria-pressed` buttons plus a hidden named checkbox in one
  `.ashby-application-form-input-yesno` box.
- Radios and checkboxes are named.
- A location combobox (`ashby-application-form-input-autocomplete`) with neither name nor id,
  whose options come from the `ApiAutocompleteGeoLocation` query.
- reCAPTCHA is loaded from `www.recaptcha.net` (`grecaptcha` defined, no visible badge).
- An "Autofill from resume" file input with no name and no Ashby class.

## Acceptance criteria (slice 1)

- [x] The adapter's name, email and resume fields are on the new recording (`recorded.test.ts`).
- [x] The driver's reader finds no form on it, so an Ashby application stays a handoff.
- [x] One submit button, by Ashby's class; each Yes/No pair sits before its hidden checkbox; the
      location combobox has no name or id.
- [x] No real names, ids, labels or option words in the fixture.

## Open questions (slice 2, the form-less driver)

Building the driver needs answers the recording can't give:

a. Whether the "Autofill from resume" uploader sits inside `.ashby-application-form-container`.
   If it does, the driver must refuse it or skip it by a rule this recording can't check.
b. `data-field-path` values were not kept. They are the only key to the unnamed location
   combobox, so a required location question can't be filled; it would be a handoff.
c. The combobox's options need a key press and the GeoLocation query, both beyond slice 3's
   limits. Recording them needs Paul's allowance.
d. A package needs the posting's question list before the page is opened. Ashby's public job API
   doesn't publish questions, and the page's GraphQL is internal (its terms are unread). The
   general filler's read (NS-316 slice 8b) could stand in, but it requires a `<form>`.

## Out of scope

Typing, clicking or sending on Ashby; recording a confirmation page; any change to the
combobox, stand-in or submit rules; reading Ashby's GraphQL from the gateway.
