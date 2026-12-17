# NS-467: Fill Lever's application form

Parent: #794

## Why

Fill-only runs on two Lever postings (Palantir, Veeva) stopped at `page_challenge` before
anything was typed. A visible Chrome showed the form with no puzzle: Lever mounts an invisible
hCaptcha whose widget and frames stay hidden until the site decides to challenge. The reader
counted the `.h-captcha` widget itself as a shown CAPTCHA, and the form's only submit button is
the hidden one tied to that CAPTCHA (`captcha_submit`), so every Lever form was refused. The
person-facing button is `button[type="button"]#btn-submit` reading "Submit application", which
Lever's own script uses to send the form.

## What changes

1. `collectPage` reads hCaptcha as a challenge only when one of its frames (https,
   `hcaptcha.com` or a subdomain, by the parsed host) is shown, or when the widget has no frame
   at all. A hidden frame alone is no challenge. reCAPTCHA, Turnstile and DataDome are unchanged.
2. `collectPage` counts per form the shown `button[type="button"]` with id `btn-submit` whose
   words are exactly "Submit application" (`leverSubmits`), checked by `checkCollected`.
3. The general driver accepts a `captcha_submit` form only on `jobs.lever.co`, only when the
   form's one submit is that hidden CAPTCHA button and there is exactly one such Lever button.
   It then presses that button (`button[type="button"]#btn-submit` inside the form) instead of
   the submit selector. Every other check (`open`'s, the read again before the click, the
   read-back of values) is unchanged, and the read just before the click must find the same
   shape (`submit_shape_changed` otherwise), so the button chosen at open is the one pressed. On
   any other host the same shape is still refused.

Item 1 holds on every site, as the invisible reCAPTCHA reading already did: an hCaptcha nobody
is shown is no challenge to a person, and pressing the site's own button solves nothing.

A challenge the site shows after the press is still a challenge: Paul's, never solved (ADR-0003).

## Tests

- hCaptcha with only hidden frames is no challenge; a shown frame or no frame is.
- `leverSubmits` counts only the exact shape.
- The driver presses `#btn-submit` on Lever's host, and refuses the same page elsewhere or when
  the button reads anything else.

## Out of scope

Lever's confirmation marker (still hand-written, #794 item 5): a pressed Lever form ends as a
`no_confirmation` handoff until a real confirmation page is recorded.
