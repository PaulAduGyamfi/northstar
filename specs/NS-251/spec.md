# NS-251: Run the form driver against a real browser in CI

Status: done
Requirements: APPLY-005, NFR-SEC-004
Rules that apply: ADR-0003, ADR-0028, `.claude/rules/gateways.md`

## Why
The form driver's own tests run on a fake page and a stand-in DOM. NS-332's beta test
(`apps/worker/src/beta-e2e.test.ts`) now runs `launchFormDriver` on real Chromium in CI, and it
covers reading, filling, uploading, submitting and reaching the confirmation. It doesn't cover the
third check the issue names: the driver keeping the page on the job site's own hosts. A Playwright
upgrade could break that guard in a real browser, and no test would see it.

## Behavior
No product change. One test file in `packages/gateways` (`launch-real.test.ts`) runs
`launchFormDriver` on real headless Chromium. Synthetic job-site pages are served by a
`context.route` handler that aborts anything else. Playwright doesn't hand a fulfilled redirect's
next hop to that handler, so the browser's proxy is a loopback port the test bound and closed:
any request the handler doesn't get fails there, except to 127.0.0.1, where only the test's own
plain-HTTP server listens, standing in for another site. Nothing reaches the network.

## Acceptance criteria
- [x] An apply URL off the adapter's hosts is refused (`DriverError`), and the browser starts no
  request at all (a request listener on the context, which also sees aborted requests).
- [x] A page script's main-frame navigation to another host is started by the browser and aborted
  by the driver's guard, so the route never sees that document. Chromium then shows its own error
  page, which isn't on the job site, so `open` refuses (`DriverError`).
- [x] A server redirect from the job site's page to another site really loads that site's form
  (the guard doesn't see redirect hops), and the driver's check of where the page ended up refuses
  it ("the page left the adapter's hosts").
- [x] A positive control: the same page with no script opens as a form.
- [x] The browser is found as the beta test finds it (`NORTHSTAR_E2E_CHROMIUM`, the pre-installed
  one, else playwright-core's own build). With none, the tests are skipped locally, but in CI
  (`CI=true`) they fail.
- [x] Each host test fails when the driver check it names is removed (checked by hand: without
  `open`'s host check, the off-host test fails; without the page-URL check, the script and
  redirect tests fail).

## Failure modes
None at run time: test only.

## Observability
None.

## Out of scope
Filling and submitting (covered by NS-332's beta test). The general filler's browser (covered by
`generic-browser-e2e.test.ts`). Any `.github/` change: Paul's Chromium step landed in #322.

## Open questions
None.
