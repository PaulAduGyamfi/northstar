# NS-462: Read Ashby forms that render late, ask texting consent or education history

Status: in progress (#1175)
Parent: #794 (found by NS-459's fill-only run; diagnosed with NS-461's reasons, #1174)
Requirements: APPLY-004, RES-005
ADRs: ADR-0034 (the general filler), ADR-0003 (no evasion)

## Why

Both Ashby jobs in the fill-only run stop before approval as `not_a_form` with reason
`no_application`. Three read-only recordings of the two public application pages, made in a
plain browser (structure only, nothing typed or pressed), show three causes. Each affects every
Ashby job:

1. **Render time.** The application form appeared after 6.8 s, then 61.1 s (Vanta), and after
   51.7 s, then 5.1 s (Plaid). The driver waits at most 20 s (`ASHBY_INITIAL_FORM_WAIT_MS`),
   inside a 60 s open (`OPEN_TIMEOUT_MS`).
2. **Phone with texting consent.** The required phone entry now also holds Ashby's
   `.ashby-application-form-texting-consent-description`, with two radios under one name that only
   they carry. Neither is marked required, and they are labelled "Yes - I consent to receiving text
   messages" and "No - I do not consent to receiving text messages". The reader counts them as
   unreachable and refuses the whole page.
3. **Education history.** `_systemfield_education_history` is an optional entry (its title has no
   required mark, and the page's marks are trusted). It holds a school combobox, degree and field
   of study boxes, four month and year selects, a "Still Student?" checkbox, and Delete and
   "+ Add Education" buttons. The reader refuses it.

## Behavior

- **Time:** an Ashby application page gets its own open budget, `ASHBY_OPEN_TIMEOUT_MS` (150 s).
  The read before approval and a submission's first open use it through `openTimeoutFor(applyUrl)`.
  - The driver waits up to `ASHBY_INITIAL_FORM_WAIT_MS` (120 s) for the container, unless the
    caller set a shorter step limit.
  - Other hosts are unchanged.
- **Texting consent:** the phone entry reads as its one tel box. Its consent radios are left alone
  only when all of these hold:
  - they are exactly two radios inside the entry's `.ashby-application-form-texting-consent-description`;
  - they share one name that nothing else in the page carries;
  - neither is required or ticked.

  Northstar never ticks either: no marketing consent (ACC-008's rule). Any other shape refuses the
  page as before.
- **Education history:** the `_systemfield_education_history` entry is left alone, and reads as no
  field, only when all of these hold:
  - its title is not required, by the page's trusted marks;
  - every text box and combobox in it is empty, every select is still on its first option, and the
    checkbox is unticked.

  A required or already filled block still refuses the page. Northstar never presses its Add or
  Delete button.
- Nothing left alone becomes part of the approved first page, so the package's field list (and its
  hash) holds only what Northstar fills. The re-read before the click applies the same rules, so a
  block that gains a value in between (Ashby's own autofill, say) refuses the press.

## Acceptance criteria

- Synthetic pages with the recorded structure:
  - The phone entry with unticked consent radios reads as one tel field.
  - A ticked or required consent radio, or a third radio, refuses.
  - The optional empty education block reads as no field.
  - A required block refuses, and so does one with a typed degree, a chosen month or a ticked box.
- The driver keeps waiting for a container that appears after 20 s, within the Ashby budget.
- `openTimeoutFor` gives Ashby's budget only to `jobs.ashbyhq.com`.
- Re-running fill-only on the two Ashby jobs fills each form and stops before the final press.

## Out of scope

- Filling education history from the resume. A required block gets its own issue when one
  shows up.
