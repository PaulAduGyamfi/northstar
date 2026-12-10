# NS-401: fill a location question from Paul's stored location, then route Ashby jobs

Status: in progress (slice 1 merged in #855; slice 2: Ashby routing and the full name)
Requirements: APPLY-002, APPLY-003, ANS-001
Rules that apply: ADR-0034, ADR-0003, `.claude/rules/gateways.md`
Parent: #793 (issue #839)

## Why
Many Ashby application pages ask a required "Where are you located?" question in a lookup box (a
combobox with no fixed options; NS-373). Northstar can't fill it, so routing Ashby jobs to the
general filler would stall. Paul (2026-12-10): location is part of his profile, filled in Settings
and used for location questions. He said "Ok" to building this, then the Ashby routing.

## Behavior
- **The answer.** Paul's location is his stored `current_location` answer ("Where do you live now?",
  Settings → "Answers for application forms"). It already exists, so no migration is needed.
- **The map.** A lookup box (a `combobox` with no options) may carry exactly that answer as text.
  `mapProblems` (`packages/domain`) refuses any other key, and any option index, on one. The Gate
  parses every package through it, so the producer and the Gate agree. The producer maps one only
  when code reads its label as the location question (`answerFactual`, `knownWording`), as for any
  setting. Ashby's own label is plain "Location", so "Location" and "Current location" join the
  question's wordings; "Preferred location", "Work location" and the like still take nothing.
- **To approve.** Paul approves exactly that text.
- **The driver** (Ashby's page, `path:_systemfield_location`):
  - It types the approved text into the location box and waits for the listbox its `aria-controls`
    names.
  - It clicks the one suggestion whose words equal the approved text (spacing and case aside).
    Never containment, never the pre-selected first result, never Enter.
  - It reads the box back before the submit. No match, two matches, or a box that doesn't hold
    the text presses nothing (a handoff).
- **The read before approval** still types and presses nothing.
- **Paul's real location** goes in no code, test, fixture, issue or commit. Tests use made-up places.

## Slice 2: route Ashby jobs to the general filler
- **Which jobs.** A job whose every ATS source is Ashby and names the same one posting
  (`ashbyPageOf`; dedupe can merge another company's copy, and To approve shows only Ashby's
  shared host, so two pages give none); a job with Greenhouse
  stays on Greenhouse, and one with Ashby and another ATS goes nowhere. NS-380's test drops Ashby
  from its "no package step" list (Paul OKed the change).
- **Which page.** Only `https://jobs.ashbyhq.com/<org>/<posting id>/application`, built from an
  Ashby source whose own URL is that posting on Ashby's host (`ashbyApplyUrlOf`: https, no port or
  credentials, `<org>/<id>[/application]` and nothing more, the id the source's own). Ashby's host
  is every company's, so the Gate takes exactly that page for such a job and refuses any other
  page there, as it already refused a shared board host.
- **Ashby's "Name" box.** It asks one full name. A new contact key, `fullName`, is Paul's stored
  first and last name joined with a space (`contactValue`), never a value of its own, so nothing is
  stored and no migration is needed. The producer maps it only for a box labelled "Name" or "Full
  name" (also "Your name", "Legal name"), never "Preferred name" (what Paul goes by is his to say).
  The Gate resolves it the same way and To approve says "your full name". A full name and email
  never make a map application-shaped ("Name" and "Email" is a newsletter's shape); Ashby's page
  counts by its resume box.
- **Unchanged.** The read before approval still only reads; the submission still needs
  `adapter:ashby` and `adapter:generic` on; every value is `new`, so Paul approves each one.

## Open questions
- Ashby's suggestions read like "City, State, Country". Paul's answer must use the same words to
  match exactly. The Settings hint under "Where do you live now?" says so ("Write it the way job sites
  list places…"). A loose match would type a place he never approved.

## Slice 3: recognize Ashby's confirmation

Paul applied by hand to an Ashby posting and sent the page that followed (2026-12-10). Ashby
confirms in place: the posting's Application tab shows a green "Success" box saying "Your
application was successfully submitted. We'll contact you if there are next steps."

- After the press, the general driver reports what an Ashby page shows: its HTML (proof only),
  the words the browser showed (`innerText`, NS-395) and whether the application's submit button
  is gone (`ShownPage`).
- `isAshbyConfirmation` takes it as a confirmation only when all of these hold: the page is the
  approved application page's exact path on Ashby's host over https, its form and submit button
  are gone (the voluntary survey's own box aside), and the words are shown now but weren't before
  the click (the security review's case: an employer's question quoting them). A page that moved
  while it was read, a form still waiting, or a page anywhere else hands off as before
  (`no_confirmation`).
- A confirmed run keeps its proof (`keepProof`, now in `proof.ts`, shared with the deterministic
  path: the HTML, a screenshot, what was typed by locator, the resume's hash) and moves the
  application `submitting` → `submitted` by Paul's approval.
- The deterministic Ashby adapter's marker (never used to send today) now also needs the
  posting's `/application` path.

**Remaining:** the address Ashby shows after submitting wasn't in the screenshot. The rule assumes
the page stays on the application path, as the Application tab suggests; if Ashby moves to
another address, runs keep handing off (the safe side) until a page from the new address is
seen. "What was sent" for a general filler submission shows its page and the time, but not the
answers by label or the site's name (its reader reads the deterministic package only). A
database-backed test of a confirmed general filler submission waits for a test helper that files
one.
