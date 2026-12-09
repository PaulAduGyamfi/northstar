# NS-251: Run the form driver against a real browser in CI

Status: in progress
Requirements: APPLY-005, NFR-SEC-004
Rules that apply: ADR-0003, ADR-0028, `.claude/rules/gateways.md`

## Why
The form driver's own tests run on a fake page and a stand-in DOM. NS-332's beta test
(`apps/worker/src/beta-e2e.test.ts`) now runs `launchFormDriver` on real Chromium in CI, and it
covers reading, filling, uploading, submitting and reaching the confirmation. It doesn't cover the
third check the issue names: the driver keeping the page on the job site's own hosts. A Playwright
upgrade could break that guard in a real browser, and no test would see it.

## Behavior
No product change. One test in `packages/gateways` runs `launchFormDriver` on real headless
Chromium. Synthetic pages are served by a `context.route` handler, and any other request is
aborted, so nothing reaches the network.

## Acceptance criteria
- [ ] An apply URL off the adapter's hosts is refused (`DriverError`), and the browser makes no request.
- [ ] A page script's main-frame navigation to another host is aborted by the driver. The route
  never sees that document request, and the form is still read on the job site's page.
- [ ] A server redirect from the job site's page to another host makes `open` refuse
  (`DriverError`); no form is returned.
- [ ] A positive control: the same page with no script opens as a form.
- [ ] The browser is found as the beta test finds it (`NORTHSTAR_E2E_CHROMIUM`, the pre-installed
  one, else playwright-core's own build). With none, the tests are skipped locally, but in CI
  (`CI=true`) they fail.

## Failure modes
None at run time: test only.

## Observability
None.

## Out of scope
Filling and submitting (covered by NS-332's beta test). The general filler's browser (covered by
`generic-browser-e2e.test.ts`). Any `.github/` change: Paul's Chromium step landed in #322.

## Open questions
None.
