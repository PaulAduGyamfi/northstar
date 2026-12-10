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

## Still open

- **Behind Next:** the code step, any sign-in or account step, and each form page with its JET
  controls (selects, file uploader, questions). All of them follow sending the email, and how
  to record them is Paul's call.
- **The code email:** its sender domain and the shape of the code or link. These need an email
  and can't be seen from the pages.
- **Host shapes:** whether other employers use host shapes other than
  `<tenant>.fa.<region>.oraclecloud.com`, such as `….fa.ocs.oraclecloud.com`. Until one is seen,
  those links read as no Oracle site, which fails closed to the general filler and a handoff.
