# NS-512: teach the extension's fill checkboxes, dropdown lists and dates

Status: in progress (agent 7, autonomous lane). Parent: #1257. Issue: #1286.
ADR-0048 (by-hand fill), ADR-0051 (labelled handoff fill), ADR-0003 (no challenge), NS-477
(Copilot pages).
Rules that apply: ADR-0086 (proposed as ADR-0080; accepted 2026-12-18), amending ADR-0048 and ADR-0051 for the clicks and the job
dates below.

## Why

`fillByLabel` (`apps/extension/src/by-hand.ts`) fills only native text boxes, text areas, selects
and legend radios. Workday, Oracle, iCIMS, SmartRecruiters and Workable forms put many answers in
checkboxes, ARIA dropdowns and date controls, so Paul types them by hand, and nothing tells him
which boxes the fill left for him.

## Behaviour

All in the page, on Paul's click, in the main frame, after the existing host and path re-check.
Nothing is ever submitted. No button, link, CAPTCHA or sign-in control is pressed.

1. **Checkboxes.**
   - A lone checkbox is ticked only when a sent answer for its exact label reads yes (`yes`,
     `true`, `checked`, `i agree`, `agree`). It is ticked by clicking the box itself, and the
     tick is read back.
   - An answer reading no leaves it unticked. A box already ticked is never unticked.
   - In a checkbox group (a fieldset legend over two or more boxes), the one box whose own label
     equals the answer is ticked, and only while none in the group is ticked.
   - A visible checkbox with no answer is never touched. If it is required, or its label reads
     as legal terms, consent, a certification, a signature, EEO (gender, race, ethnicity,
     veteran, disability, orientation, pronouns) or marketing, it goes on the "Needs your click"
     list.
2. **ARIA dropdowns.**
   - An `<input>` with `role="combobox"` or `aria-haspopup="listbox"`, empty and with an answer
     for its exact label, is focused and typed into with the native value setter. It then gets
     `input` and `change` events.
   - The fill then waits up to 2 s for options in the listbox its `aria-controls` or
     `aria-owns` names. It picks the one visible `role="option"` whose normalized text equals the
     answer exactly. The pick is a mouse down, mouse up and click on that option. It is never
     the highlighted row, never Enter, never fuzzy, and never an option that is or holds a
     button or link.
   - After the pick it blurs the input, and reads back the input's value or the option's
     `aria-selected`.
   - When there is no single match, the typed text is cleared and the box goes on "Needs your
     click". The same happens when a pick doesn't hold.
   - A dropdown that is not a text box (a `button` or `div` combobox) is never pressed. With an
     answer it goes on "Needs your click".
3. **Dates, from the stored employment record only.**
   - `POST /applications/by-hand-values` adds `positions`: each official position's employer,
     start and end date (`readEmploymentFacts`), and nothing else.
   - A work-history section is found from an employer box (`Company`, `Employer`, …) whose
     value Paul or the site already typed and that equals exactly one position's employer. The
     section is the widest ancestor holding only that employer box.
   - Inside the section, start and end (`Start date`/`From`, `End date`/`To`) date controls are
     filled, only while empty:
     - `type="date"` needs a full date, so a month-only fact skips it;
     - `type="month"`;
     - split Month and Year selects or boxes inside a fieldset or `role="group"` labelled start
       or end. The month matches by number or English month name, the year by the four digits.
   - A current position's end is left alone.
   - Free-text answers never fill a date control.
   - The labelled handoff fill (ADR-0051) sends no positions, so it fills no dates.
4. **Summary.**
   - The result adds `needsClick`, the labels (each at most 80 characters, at most 10) of the
     boxes left for Paul. It is present only when non-empty.
   - The popup says how many were filled, how many couldn't be filled, and lists "Needs your
     click" by the form's own label, as text only.
5. **Kept rules.**
   - No new permission or host.
   - `no-background-linkedin.test.ts`, `no-sources.test.ts` and `plain-words.test.ts` keep
     passing.
   - `fillByLabel` stays self-contained (Chrome serialises it). It is now async, so a dropdown
     can wait for its options.

## Review follow-ups

- A dropdown pick counts only when the page marked the row selected, or closed the list with the
  box holding the answer. A row inside a link, button, label or form control is never pressed.
  All dropdowns together wait at most 5 s, and the page's host is checked again after each wait.
- A date section is the smallest one holding the employer box and a date control, with exactly
  one place for each date and no school box. With more filled employer boxes than stored jobs,
  no date is filled.
- A fieldset is a checkbox group only when its legend has an answer.
- Labels shown to Paul lose control, format (bidi, zero-width) and quote characters.

## Tests

- `by-hand-fill.test.ts` (new) runs `fillByLabel` in real Chromium through `page.evaluate`, as
  Chrome does. It uses offline synthetic fixtures (`page.setContent`, a dead loopback proxy, the
  NS-491 guard) shaped like Workday, Oracle, iCIMS, SmartRecruiters, Workable and a custom form,
  and covers each rule above, including refusals.
- The existing plain-object tests in `by-hand.test.ts` await the now-async function; their
  assertions are unchanged.
- The API's `positions` are covered in `by-hand-fill.test.ts` (apps/api).

## Acceptance criteria

- The rules above hold in real Chromium on every fixture. Submit is never pressed, and a
  CAPTCHA or MFA box is never touched.
- `/verify` passes in `apps/extension` and `apps/api`.
