# NS-600: Give deterministic Greenhouse a bounded post-press settle before judging confirmation

Status: approved by Paul (2026-12-20)
Issue: #1527 (`agent-filed`, Parent: #1405; audit item G2)
Requirements: APPLY-* (unattended send), RES-006 (no blind retry, no false success)
Rules that apply: ADR-0002, ADR-0028, ADR-0088 (`verdictFor`), ADR-0100 (the strict Greenhouse
marker, Proposed), `.claude/rules/gateways.md` (NS-387, NS-395, NS-529, NS-596), `.claude/rules/tests.md`

## Why
A Greenhouse send is judged on one page read taken right after the browser settles. The deterministic
driver already waits, within its limits, for the page to leave the form's address (`waitForURL`, at
most 30 s, #794 item 8) and then for the network to go quiet. So the issue's premise that there is
"no settle" is only half right. The gap left is the moment after both waits: a page whose own script
draws the receipt (Greenhouse's current board is client-rendered) can be network-quiet before the
thank-you words are painted or the form is removed. That read fails the strict NS-596 marker, the
send ends `needs_human`/`no_confirmation`, and the per-site breaker pauses Greenhouse after one
real application. Ashby's path already closes the same gap with a 5 s render wait
(`ASHBY_RENDER_WAIT_MS`, generic-browser.ts).

## Behavior
1. After the existing `waitForURL` and `networkidle` waits in `fillAndSubmit`
   (`packages/gateways/src/apply/browser/driver.ts`), when the page is no longer on the form's
   address, the driver watches for the receipt to finish drawing. It reads the page every 250 ms for
   at most `RECEIPT_WATCH_MS` (5 s, the same as Ashby's, within the step's own limit) and stops early
   once the page shows no form and no submit control and its shown words differ from the words read
   before the click.
2. It only watches: no click, key, navigation or retry. `guard()` runs each turn, so a closed or
   stopped driver ends it. A read that fails because the page is mid-change counts as "not yet".
3. A page still on the form's address is not watched (the strict marker needs another address
   anyway), so a send that never moved ends exactly as today.
4. Then the driver takes the same `snapshot(false, before)` as today. What counts as a receipt is
   unchanged: `isGreenhouseConfirmation` (NS-596) stays the only test, in `submit.ts`, through
   `verdictFor`. The watch's stop rule decides nothing; it only ends the wait.

## Acceptance criteria
- [x] Failing first: a Greenhouse confirmation that is drawn a few reads after the press (the
      form still there at the first read) passes the strict marker (`isGreenhouseConfirmation`
      on the real driver's answer, driver.test.ts; `submit.ts` already ends `submitted` by `dom`
      on such a page, NS-596's tests).
- [x] A page that moves but never shows the receipt within the bound stops watching after
      `RECEIPT_WATCH_MS` and the marker still refuses it, so it ends `needs_human`/`no_confirmation`
      as today (no false positive). So does a page that drops the form but shows no receipt.
- [x] A page that stays on the form's address isn't watched: same ending as today.
- [x] The watch takes no browser action but reads and `waitForTimeout` (driver step list).
- [x] A driver closed or stopped during the watch takes no further action.
- [ ] `/verify` green in `packages/gateways` and `apps/worker`.

## Failure modes
- The page never draws a receipt: the watch ends at its bound, the read is judged as today, and
  the send ends `needs_human` (fails safe, breaker as today).
- A page script fakes a receipt during the watch: the stop rule only ends the wait; the strict
  marker still decides, on the same reading as today.
- The step's time runs out: the watch is bounded by the smaller of the step's limit and 5 s.

## Observability
No new event. The driver's step trace (`onStep`) and spans keep their fixed codes; the watch adds
no URL, words or values anywhere.

## Out of scope
- Any change to what counts as a receipt (that would be `needs:paul`).
- The general filler's paths (Ashby and Lever already watch), other adapters' markers.
- Going live: recording a real Greenhouse confirmation, accepting ADR-0100, the site switch.

## Also in this branch
- ADR renumber: the Greenhouse record moves from ADR-0099 to ADR-0100, because Paul's open #1524
  (NS-598) also adds an ADR-0099 (Paul, 2026-12-20: "You decide").

## Open questions
- The real Greenhouse receipt's render timing is unknown until Paul's recording; 5 s matches
  Ashby's and can be tuned only from that recording.
