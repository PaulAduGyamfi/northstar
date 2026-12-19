# NS-569: Say whether Lever's invisible check was asked and answered after the press

Parent: #794. Issue: #1443. Requirements: APPLY-004, OBS-001.
Rules: `.claude/rules/gateways.md` (NS-467, NS-480, NS-529, NS-553, NS-565), ADR-0003, ADR-0088.

## Problem

A real press on a hosted Lever form can end with the form not sent and no puzzle shown. Lever's
page script asks its invisible check first and clicks the hidden submit only when the check
answers (its public page script, read 2026-12-19). NS-565 stops before the press when the browser
finds a field not valid. What is left can't be told apart from outside: the check was never asked,
it was asked and never answered, or it answered and the form still stayed.

## Change

- After the press on `jobs.lever.co`, the "Lever post-click form" line also carries two fixed
  values: `checkAsked`, how many POST requests the page made to the check's own service after the
  press (`isHcaptchaService`), and `checkAnswered`, whether the check's answer field holds
  anything (`true`, `false` or `"unread"`). The field is read only when the form's POST did not
  leave, within 2 s, by `leverCheckAnswered`, checked by `checkAnswered`.
- `pnpm start` adds plain words to "didn't see the form go out": the check answered, so the form
  itself held it; the check was asked and didn't answer; or the check was never asked. Unread
  values add nothing. A send the guard refused is said first.
- Paul agreed (2026-12-19) to change the NS-553 test's assertion that the line holds only `posted`.

## Limits

- A diagnostic only. It never decides "sent" (ADR-0088), never allows another press and never
  touches the check (ADR-0003). The answer itself never leaves the page.
- The count is of requests the driver's guard saw, not of answers. A request that failed still
  counts as asked.
- Every POST to the check's hosts after the press counts, its own reporting included, so a count
  above zero doesn't prove the check itself ran.
- `sendRefused` counts form sends (navigation POSTs) the driver's own guard refused after the
  press: a send to another address, a second send. Then the terminal names the guard, not the form.
- The field is read only while the page is still the one pressed.
- The field's id is Lever's own today. A page without it reads as unread.

## Tests

In a real Chromium, on a synthetic Lever page whose press sends nothing: the line says how many
times the check was asked and whether the field was filled, and never the field's content. The
NS-553 cases keep one line, now with the new values. A request to the check before the press is
not counted, and a send the guard refused is counted and leaves the field unread. Unit tests for the reader, its check and the
terminal's words.
