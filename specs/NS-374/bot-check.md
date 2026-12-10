# NS-374 item 6: read a DataDome bot check as a captcha

Parent: #794 (NS-374, robustness bar), item 6. Assigned by the orchestrator on 2026-12-10.

## Problem

SmartRecruiters' one-click flow answered headless Chromium with a 403 and a bot check served
from `captcha-delivery.com` (DataDome; `specs/NS-142/recorded-3.md`). The page reader
(`collectPage`, `packages/gateways/src/apply/browser/collect.ts`) knows reCAPTCHA, hCaptcha,
Turnstile and Cloudflare's interstitial, not DataDome. Such a page has no form, so it ends as
`form_changed` (or, before approval, `not_a_form`) and opens no "Finish it yourself" card that
names the challenge. Many company career sites sit behind DataDome too, so the general filler
meets the same page.

## Change

- `collectPage` sets `visibleCaptcha` when the page holds an `<iframe>` whose `src` is on
  `captcha-delivery.com` or one of its subdomains (https or protocol-relative, parsed as a URL;
  never matched by substring). DataDome shows its challenge, and its device check, in that frame.
- Its script (`ct.captcha-delivery.com/c.js`) is loaded by ordinary protected pages too, so a
  script tag alone never counts.
- `challengeOf` already reads `visibleCaptcha` as `captcha`, so both drivers, `readGenericPage`
  (`page_challenge`) and Oracle's site check pick it up with no other change.
- Recognition only (ADR-0003): nothing is solved, retried or worked around; the card is Paul's.

## Tests

- A synthetic block page (no form, an iframe from `geo.captcha-delivery.com`) gives
  `visibleCaptcha` and `challengeOf` → `captcha`, and the driver's `open` answers a `captcha`
  challenge, not a missing form. The recording keeps only the bot check's host, so the frame's
  shape is hand-written from DataDome's known block page until a page is recorded.
- The host matches whatever its case, a trailing dot or a port; plain http and a userinfo trick
  (`captcha-delivery.com@example.com`) don't.
- A hidden frame counts too, on purpose, as hCaptcha does: a handoff is the safe side.
- A page that loads only DataDome's script gives no captcha.
- An iframe on a lookalike host (`captcha-delivery.com.example.com`, `notcaptcha-delivery.com`)
  or with an unparseable `src` gives no captcha.

## Decisions made without Paul

- The frame's host decides, not the 403 or the page's words: the status isn't in the reader's
  view, and words differ by language.

No migration, no new reason code, no dependency.
