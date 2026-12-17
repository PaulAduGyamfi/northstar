# NS-480: Let Lever's invisible hCaptcha reach its own service

Parent: #794

## Why

NS-467 lets the general driver press Lever's "Submit application" button. Lever's script then
runs its invisible hCaptcha, which asks hCaptcha's own service (POST requests to
`api.hcaptcha.com`) for a token before it sends the form. On a hosted job site the request guard
aborts every non-GET request but the one main-frame POST of the form, so the token never comes,
the form is never sent, and every real Lever run would end as a `no_confirmation` handoff.
NS-477 keeps Lever among the four sites sent headless, so this has to work.

## What changes

On `jobs.lever.co` only, while the session is open (not closed or stopped), a request that is not
a navigation and goes to hCaptcha's own service (https, default port, `hcaptcha.com` or a
subdomain by the parsed host: `isHcaptchaService`) passes the guard. It is never counted as the
form's one POST. Every other rule is unchanged: the public-address check runs first, any other
non-GET request on a hosted site is still aborted, the main frame stays on the apply host, and a
lookalike or plain-http host is refused.

Nothing is solved or evaded (ADR-0003): the site's own check runs as it would for a person, and if
hCaptcha shows a puzzle, the driver reads a shown hCaptcha frame as a challenge (NS-467) and the
run is Paul's.

## Tests

- On Lever's host, hCaptcha's requests pass; a lookalike host, plain http, and a POST to Lever's
  own host that isn't the form are aborted; after close, hCaptcha's are aborted too.
- On another hosted site (Workable), hCaptcha's POST is still aborted.

## Out of scope

Recording a real Lever confirmation page: the receipt check (`hostedReceiptPath`, the visible
receipt words) stays as it is until Paul's first real Lever submit shows the page.
