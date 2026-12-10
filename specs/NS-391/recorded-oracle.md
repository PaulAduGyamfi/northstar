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

## Still open

- **Behind section 1's Next:** the later pages (questions, disclosures, review, Submit). Next on
  section 1 saves Paul's contact details and address to Oracle, so recording them is Paul's call.
- **The comboboxes' lists:** what a `cx-select-input` shows when opened (needs a click and,
  for some, typing).
- **The code email:** its sender domain, for the verification window. Paul has the email; its
  headers weren't read.
- **Host shapes:** whether other employers use host shapes other than
  `<tenant>.fa.<region>.oraclecloud.com`, such as `….fa.ocs.oraclecloud.com`. Until one is seen,
  those links read as no Oracle site, which fails closed to the general filler and a handoff.
