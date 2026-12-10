# NS-373: Fill Ashby applications on the page Ashby builds without a form

Status: slice 1 merged (#808), 2a merged (#820); 2b (the driver) built; 2c (the producer) next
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

## Paul's answers (2026-12-10)

- (a)–(c): "Allow both (Recommended)": one more read-only recording that keeps each entry's
  `data-field-path` (made synthetic in the fixture) and the uploader's place, with one key press in
  the location box and its own `ApiAutocompleteGeoLocation` lookup. Nothing submitted, structure
  only, nothing personal.
- (d): "Read the page (Recommended)": extend the general filler's one-time page read to Ashby's
  container; never Ashby's internal GraphQL.

## The second recording (`specs/NS-373/record-ashby-2.mjs`, run once on 2026-12-10)

Same posting, same filter, plus the location lookup only after the key press. The page sent one
location lookup on focus, before the press; it was refused.

- (a) closed: "Autofill from resume" sits outside every `.ashby-application-form-container`, in
  `.ashby-application-form-autofill-uploader`. The driver reads only inside the container.
- Each question is a `.ashby-application-form-field-entry` with `data-field-path`: the system
  fields keep their names (`_systemfield_name`, `_systemfield_email`, `_systemfield_resume`,
  `_systemfield_location`), the company's questions a uuid.
- Each entry's label is `label.ashby-application-form-question-title`. For text fields its `for`
  names the input; for Yes/No and the location box it names nothing.
- Required is the `required` attribute on name and email only. On every other question the only
  mark is a generated `_required_…` class on the label, which can change any day. The driver
  trusts that mark only when the name field's label (required by its own attribute) carries it,
  which shows the mark still means required on that page. Otherwise it treats every question in
  the application container as required: it fills it or hands off.
- Radio and checkbox questions are `fieldset.ashby-application-form-input-radio-group` /
  `-checkbox-group`, not field entries.
- A second container sits inside `.ashby-survey-form-container`: Ashby's voluntary demographic
  survey. The driver never fills it.
- (b) and (c) closed: the location box is the one `[role=combobox]` in the
  `_systemfield_location` entry. After one key press its `aria-controls` names one
  `div[role=listbox]` (its id unique in the page) holding `div[role=option]` results with class
  `ashby-application-form-input-autocomplete-popup-result`, no children, no button or label above.
  The **first result is already `aria-selected="true"`**, so the driver never presses Enter: it
  clicks the one option whose text equals the approved value, or hands off.

## Acceptance criteria (slice 2a)

- [x] The recorded page's questions read as a `GenericFormPage` (locator, kind, label, options,
      required), leaving out the autofill uploader and the voluntary survey.
- [x] Required marks are trusted only when the name field's title carries one; a question with
      no title, or on a page whose marks aren't trusted, is required.
- [x] Refused (`unreachable_field`): a control outside a question, an unknown shape, a field hidden
      from sight, a text field whose title names another control, a combobox outside the location
      entry, Yes/No in another order, a radio with no label, a nested question, two groups sharing
      one title, a survey inside the application.
- [x] Refused by Ashby's own facts: a `<form>` (`has_form`), not exactly one application container
      (`no_application`), not exactly one submit button (`submits`).
- [x] A locator names exactly its own control in the whole page (else the field's own id), never
      a place (`@`) or `path:`; only the location box is `path:_systemfield_location`.
- [x] The general reader still never reports a combobox.

## Acceptance criteria (slice 2b)

- [x] On `jobs.ashbyhq.com` the general driver reads with `collectAshbyPage`, fills the approved
      text answers, presses the approved Yes/No button, picks the approved radio, uploads the
      resume and presses Ashby's one submit button (real Chromium, synthetic page).
- [x] A Yes/No answer that doesn't stay pressed presses nothing (`ashbyValueOf` reads
      `aria-pressed` back before the click).
- [x] The location box is never typed into, and the survey is never answered.
- [x] The read before approval and the submission on Ashby's host also need `adapter:ashby`.

## Slice plan for the driver (each its own PR on #793)

- **2a, the reader:** `collectAshbyPage` (self-contained in the page) with
  `checkAshbyCollected`: the application container's entries as fields (locator, kind, label,
  options, required), leaving out the uploader and the survey, refusing any control in the
  container it can't place. Its tests run it from its own source in real Chromium on a synthetic
  page built from the second recording's structure (above), with every request aborted, as
  `launch-real.test.ts` does: the stand-in DOM can't show what `closest`, computed style and
  `getClientRects` answer in a real page.
- **2b, the driver:** fill text by name, the resume by its id, Yes/No by pressing the button (never
  one already pressed) and reading `aria-pressed` back together with the hidden checkbox the page
  sends, a fieldset by its member's place, then read the page again and press the one submit
  button. Behind `adapter:ashby`.
  The page reports the reader's counts itself, so the driver never acts on them: it counts the
  one container and the one submit button with Playwright's own strict locators, reads again right
  before the click, and finds a field by its entry path (`path:`) only for the location box.
  The location box is never typed into in this slice: a package can't map a value to a combobox
  with no options, so a required location question stops the package (2c must treat it as
  `unmapped_required`, a handoff) until a later slice adds a stored location to type.
- **2c, the producer:** the general filler's one-time page read takes Ashby's container, so the
  job pipeline files an Ashby package to the Gate.

## Out of scope

Typing, clicking or sending on Ashby; recording a confirmation page; any change to the
combobox, stand-in or submit rules; reading Ashby's GraphQL from the gateway.
