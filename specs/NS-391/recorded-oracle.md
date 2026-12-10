# Oracle Recruiting Cloud apply pages: recorded structure (2026-12-10)

Paul approved one recording on #794, of his example posting on #817. Structure only, never a
submission.

Recorded from that one public Oracle Recruiting Cloud ("Candidate Experience") posting,
`<tenant>.fa.us2.oraclecloud.com/hcmUI/CandidateExperience/en/sites/<site>/job/<id>`, rendered
in headless Chromium.

**How it was recorded:**
- Every non-GET request was to be aborted; none was sent.
- Nothing was typed.
- Only in-page view openers were pressed: "Apply Now" (`button.apply-now-button`) and the terms link
  (`a#legal-disclaimer-link`). The cookie banner's Accept and Reject were left alone: they are a
  consent choice.
- The orchestrator agreed: no email address was typed, because that makes Oracle send a real code
  email. The recording stops at the email page.

**Hosts the pages need:**
- the tenant's own host;
- `static.oracle.com`, the JET/Redwood app code. Without it the page renders nothing.

The employer's own branding hosts were blocked, and the views still rendered.

**Markers:** the app is Oracle JET with Knockout. Its markers are `data-bind` bindings, classes,
and a few stable ids (`primary-email-0`, `legal-disclaimer-checkbox`, `legal-disclaimer-link`).
There is no `data-automation-id` scheme like Workday's. The `-0` and `-1` suffixes are field
indexes in the form, so a driver should match `name` and the id prefix, never the suffix alone.
One more marker: `data-qa="emailVerificationCancelButton"`.

## Posting (`…/job/<id>`)

- `button.apply-now-button` ("Apply Now"), `data-bind` `click: click, enable: isEnable`. Pressing
  it changes the route in the page; no request other than GETs.
- Also on the page: "Copy Link", "Add Job to My Job Selections", the language menus
  (`cx-menu-button`), and Profile and Sign Out buttons in the user menu (hidden while signed out).
- Cookie banner: a `role="dialog"` with `aria-label="Cookie Consent Message"`, holding "Accept
  All", "Reject All" and "Manage Preferences". It is open on every view, and it doesn't block
  the Apply button.

## Email step (`…/job/<id>/apply/email`)

One `form` (`data-bind` `submit: next`). There is no CAPTCHA, iframe or challenge on this view.

**The email field:** `input#primary-email-0`, `name="primary-email"`, `type="email"`,
`autocomplete="email"`, `aria-required="true"`. Its label has class
`input-row__label--required`.

**The honeypot:** `input#honey-pot-1`, `name="honey-pot"`, `aria-hidden="true"`,
`tabindex="-1"`, labelled "honeypot". It must never be filled, like Workday's `beecatcher`.

**The terms checkbox:**
- `input#legal-disclaimer-checkbox`, `type="checkbox"`, `required`. It is a hidden native control
  (class `input-row__hidden-control`), bound to `checked: legalDisclaimer.isAccepted`.
- Its label is `label[for="legal-disclaimer-checkbox"]`, reading "I agree with the terms and
  conditions".
- Inside the label, the visible toggle is `span.apply-flow-input-checkbox__button` (`click:
  toggleAccepted`), and the "terms and conditions" words are the link `a#legal-disclaimer-link`
  (`click: $parent.openDialog`).

**The notice:**
- `oj-dialog.standard-apply-flow-agreement__dialog` (`role="dialog"`). It is in the page but
  empty until the link opens it: the heading "Terms and Conditions" (`h1`, `text: headerText`).
- Opened, it shows about 1,350 characters of notice text in `.app-dialog__content`, with 2
  links, no iframe, a Close button (`app-dialog__close`, `aria-label="Close"`) and an "Agree"
  button (`app-dialog__footer-button`, `click: accept`).
- So the notice is readable before it is accepted (ADR-0039 open question 2, as for Workday).
  Its hash should be taken from `.app-dialog__content` after the dialog opens.

**The buttons:**
- Next: `button[type="submit"].apply-flow-pagination__button`, `aria-label="Next"`, enabled by
  `isNextButtonEnabled`. Pressing Next is what sends the email, so it is never pressed while
  recording.
- Cancel: `button.apply-flow-pagination__button`, `data-qa="emailVerificationCancelButton"`.

## The code step (recorded 2026-12-10, Paul's address, Paul's code)

Paul chose "agent types, I give code": the recorder typed his own address, ticked the terms box
after the notice was read and hashed, left the honeypot empty, and pressed Next once. Paul pasted
the code from his Gmail, and the recorder typed it and pressed Verify. Neither the address nor the
code is kept in any file. All five writes went to the tenant's own `hcmRestApi`; nothing else was
sent anywhere.

- The code form is `form.pin-code-verification` with 6 inputs
  `input.pin-code-input__input`, one digit each, typed in order.
- One Verify button. A press with the mouse can be covered by the cookie banner
  (`.orc-cookie-banner`), as Next can; focusing the button and pressing Enter works.
- A good code goes straight to the form's first page (`…/job/<id>/apply/section/1`). No account
  or password step was shown: the email code is the sign-in.

## The form's first page (`apply/section/1`)

Recorded as structure only; no value was typed, nothing on this page was pressed, and Submit was
never reached. One `form.apply-flow__content-form`, in blocks (`.apply-flow-block--<kind>`):

**Import your profile** (`--profile-import`): an `input[type=file]`
(`.apply-flow-profile-import-awli__file-upload`) behind a "Resume" button. Never used: it fills
the form from a parse Northstar can't check.

**Supporting documents and URLs** (`--file-upload`):
- A resume from earlier on this site may already be attached: it shows as a download button
  (`.attachment-upload-button__download`, the file's name as text) with "Remove Resume". So the
  site keeps files between applications, and the filler must read what is attached before
  uploading.
- Cover letter: `input[type=file]#attachment-upload-<n>`, `name="attachment-upload"`.
- Links: `input[type=url]`, `name="siteLink-1"`…`siteLink-3`, each but the first with a Remove
  button.

**Contact information** (`--personal-information-basic`):
- Title: `ul[role=radiogroup][aria-label=Title]` of `button[role=radio].cx-select-pill-section`
  pills (one may come preselected, `--selected`). Not a native radio.
- Plain inputs by `name`: `firstName`, `lastName` and `namInformation15` ("Preferred Full Name")
  are required (`aria-required="true"`, label `--required`); `suffix`, `previousLastName`,
  `middleNames` are optional.
- `email` is shown disabled with its own Edit button: the address the code went to. Never edited.
- Phone: a country-code combobox (`input[role=combobox].cx-select-input`, `name="phoneNumber"`,
  `id="country-codes-dropdownphoneNumber"`, with reset and toggle buttons) and an
  `input[type=tel]` with no name (`aria-label="Phone Number"`, `maxlength=30`).

**Address** (`--personal-information-address-v2`):
- Required comboboxes (`input[role=combobox].cx-select-input`, each with
  `<id>-reset-button` and `<id>-toggle-button`): `country`, `postalCode`, `city`, `region2`
  (State), `region1` (County).
- `addressLine1` is required and an auto-suggest combobox (`cx-select-input--auto-suggest`).
- Optional plain inputs: `addressLine2`, `addressLine3`, `addlAddressAttribute4` (Tax District).
- Which fields show depends on the country, so the page must be read again after it is chosen.

**Pagination:** Back, and Next (`data-qa="applyFlowPaginationNextButton"`, `type="button"`).

What this means for the driver (slice 3): ids end in a running index (`firstName-39`), so fields
are found by `name`; seven controls are script-built comboboxes that NS-316's `pickComboOption`
doesn't cover as recorded (no `aria-controls` list was captured, since none was opened); and the
title pills and the nameless phone input refuse the general filler as it is today.

## Filling section 1 (recorded 2026-12-10, Paul's details, given in the session)

Paul gave his details in the session and they were typed, never written to a file. What the
widgets need:

- Plain inputs take `fill`, then Tab. The phone input reformats what was typed, so a driver
  can't read it back character for character.
- The `cx-select-input` comboboxes (`aria-haspopup="grid"`) open a `div.cx-select__list` named
  by `aria-controls` (`<id>-listbox`). Its choices are `[role="row"]` rows, not
  `role="option"`, so NS-316's `pickComboOption` doesn't read them as they are. A choice is
  clicked on its row or on the cell whose text is exactly the value.
- The country list filters by what is typed. Typing "United States" left 2 rows, one of them a
  longer name containing it, so only an exact match is safe.
- ZIP, city, state and county fill in order. The ZIP list answers the typed code with one row.
  The city list for that ZIP had 3 rows, and the state list shows the postal code ("NY", not the
  name). Each is opened with its `<id>-toggle-button`.
- Address Line 1's suggestions come from `elocation.oracle.com` (Oracle Maps). That host is off
  the tenant, so a driver types the line and leaves the suggestions alone; the typed line is
  accepted.
- Escape after typing in a combobox can clear the typed value: never press it to close a list.

## Section 2: profile items

Education (required), Experience, Skills, Licenses and Certificates and Languages, each a
`--tile-profile-items` (or `--skill`, `--unique-tile-profile-items`) block of saved tiles with
Edit and Delete icon buttons and an "Add …" button (`data-qa="add<n>"`). The site kept Paul's
tiles from an earlier application, so Next went through with nothing typed. A first-time
applicant has to add an Education tile, which opens its own form (not recorded).

## Section 3: application questions

`.apply-flow-block--disqualification-questions`: 20 required Yes/No questions written by the
employer (age, legal authorization, sponsorship, past employment with the employer, government
roles and contracts, conflicts of interest with its auditor, outside work, restrictive covenants).
Each is a `div[role=radiogroup].input-row--radiogroup` labelled by its question
(`<questionId>-<n>-label`), with two hidden `input[type=radio]` named `<questionId>-<n>`, each
followed by a visible `label.apply-flow-input-radio[for=<radio id>]` reading "Yes" or "No". The
click goes on that label. Some questions carry an extra `p` of definitions. The question ids
are long numbers fixed per question; the `-<n>` suffix is a running index.

Most of these questions name the employer or its auditor, so a factual setting doesn't answer
them. Only authorization, sponsorship and "ever worked here" match a known question.

## Section 4: last page, with Submit

- **Demographics** (`--diversity`): an equal opportunity statement, an "Other Veteran" checkbox
  (`label.apply-flow-input-checkbox` for `af-checkbox-…`), and `cx-select-input` comboboxes for
  Gender (International) and Race/Ethnic Group. All are optional and voluntary; a filler leaves
  them alone unless Paul set an answer.
- **Veteran Information** (`--veteran`): one optional `cx-select-input`, Veteran Status.
- **E-Signature** (`--apply-flow-e-signature`): two paragraphs of attestation text, the second
  folded behind "Show More" (`button.text-truncate__toggle`), and a required plain input
  `name="fullName"`, "Full Name". Typing a name here signs the statement, so only an approved
  package may fill it.
- **Pagination:** Back and `button.apply-flow-pagination__submit-button` "Submit" (no `data-qa`,
  no `aria-label`). There is no Next on this page. Submit was never pressed.

Every section's Next saves that section to the tenant (11 writes to its `hcmRestApi` in all). So
an application that stops partway leaves a draft on the site, which the next visit resumes.

## Still open

- **Education's add form:** what "Add Education" opens, for an applicant with no saved tile.
- **After Submit:** the confirmation page. Recording it needs a real submission.
- **The code email:** its sender domain, for the verification window. Paul has the email; its
  headers weren't read.
- **Host shapes:** whether other employers use host shapes other than
  `<tenant>.fa.<region>.oraclecloud.com`, such as `….fa.ocs.oraclecloud.com`. Until one is seen,
  those links read as no Oracle site, which fails closed to the general filler and a handoff.
