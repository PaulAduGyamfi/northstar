# ADR-0086 — The label fill may tick a box, pick a dropdown row and fill job dates

**Status:** Accepted by Paul on 2026-12-18 ("Yes, accept both", in the agent's session; NS-539, #1361). Proposed as ADR-0080; renumbered to 0086 because ADR-0080 is the one-click fill and 0084 and 0085 were reserved · **Date:** 2026-12-18 · **Amends:** ADR-0048 (what the by-hand read gives,
and "it never clicks") and ADR-0051 (the labelled handoff fill follows ADR-0048's fill rules)

## Context
The extension's "Fill this form" (`fillByLabel`, `apps/extension/src/by-hand.ts`) fills only text
boxes, lists and legend radios. Workday, Oracle, iCIMS, SmartRecruiters and Workable put many
answers in checkboxes, typeahead dropdowns and date controls, so Paul still types those himself,
and nothing tells him which boxes the fill left (NS-512, #1286, parent #1257).

ADR-0048 says what the by-hand read gives: contact details, settings and banked answers. It also
says the fill "never clicks, never submits and never touches a sign-in, CAPTCHA or account step".
A checkbox that keeps its state in a framework only takes a tick from a click, and a typeahead
only takes a choice from a press on its row. Job dates live in the official employment record
(`readEmploymentFacts`, DX-011), which ADR-0048 does not list.

## Decision
- **Checkboxes.** `fillByLabel` may tick a checkbox only when a sent answer names it:
  - a lone box whose label's answer reads yes;
  - or the one box, in a fieldset whose legend has an answer, whose own label equals that
    answer.

  It ticks by clicking that box itself, reads the tick back, and never unticks. An unanswered box
  that is required, or whose label reads as terms, consent, a certification, a signature, EEO or
  marketing, is listed for Paul (`needsClick`) and left alone.
- **Dropdowns.** For a text-box dropdown (`role="combobox"` or `aria-haspopup="listbox"`), it may
  type the answer and press the one `role="option"` in the listbox the box itself names
  (`aria-controls`/`aria-owns`) whose text equals the answer exactly. It presses with mouse down,
  mouse up and click events on that row only.
  - **Never pressed:** a row that is, holds or sits inside a link, button, label, summary or
    form control. It never presses Enter or the highlighted row.
  - **Readback:** a pick counts only when the page marked the row selected, or closed the list
    with the box holding the answer.
  - **No pick:** with no single match, or a pick that didn't hold, it clears what it typed and
    lists the box.
  - **Time limit:** all dropdowns together wait at most 5 seconds.
  - **Button dropdowns:** a dropdown that isn't a text box is never pressed.
- **Job dates.** `POST /applications/by-hand-values` adds `positions`: each official position's
  employer and start and end dates, never its title. It sends at most 30, only when there are
  any, and only after the one-time grant is spent and `by_hand.prefilled` is written.
  - **Where:** `fillByLabel` fills a date, month or split Month/Year control only inside the
    smallest section that holds exactly one filled employer box, equal to that position's
    employer, and a date control.
  - **Refused:** a section with a school box, or more than one place for the date.
  - **No guessing:** it never invents a day and leaves a current job's end empty.
  - **Probing:** with more filled employer boxes on the page than stored jobs, it fills no
    date at all.
  - **Handoffs:** the labelled handoff fill (ADR-0051) sends no positions.
- **Unchanged.** It never submits and never presses a button or link. It never touches a
  control whose label reads as a human or sign-in check (a word list: robot, CAPTCHA,
  verification or one-time code, MFA), whatever was sent. It adds no new permission or host.
  The popup shows `needsClick` as text: at most 10 labels of 80 characters, with control,
  format and quote characters removed.

## Alternatives considered
- **Set `checked` and fire events instead of clicking:** React-style forms ignore it, so the box
  looks ticked but the form sends it unticked.
- **Press Enter on the typeahead's highlighted row:** the highlighted row is often not the
  answer (Oracle highlights the first match), and Enter can submit a form.
- **Send job dates as labelled answers:** a form repeats "Start date" in every job and school
  row, so a label alone can't say which row a date belongs to.
- **Leave all of these to Paul:** this is the minute per job that ADR-0048 set out to save.

## Consequences
- More of each form fills on Paul's click, and the popup names what is left for him.
- A page now receives Paul's job dates in the fields it shows for them, which ADR-0048 didn't
  allow. These are the same dates he would type, served only under the one-time grant.
- The word lists are English and best effort. Anything they miss is left alone unless a sent
  answer names it.
- `fillByLabel` is async and waits for dropdown rows, so it must stay self-contained (Chrome
  serialises it). `apps/extension/src/by-hand-fill.test.ts` holds these rules in real Chromium.
- Open question for Paul: whether a checkbox answer may ever come from a rule-banked answer.
  Today the by-hand read serves only answers he approved himself.
