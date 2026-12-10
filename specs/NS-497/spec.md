# NS-497: fill a location question from Paul's stored location, then route Ashby jobs

Status: in progress (slice 1: the location answer and the driver's lookup step)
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

## Slice 2 (later in this ticket)
Route Ashby-only jobs to the general producer: `genericApplyUrlOf` gives them
`https://jobs.ashbyhq.com/<org>/<posting id>/application`, and NS-380's test flips its Ashby
case (Paul OKed the change).

## Open questions
- Ashby's suggestions read like "City, State, Country". Paul's answer must use the same words to
  match exactly. The Settings hint under "Where do you live now?" says so ("Write it the way job sites
  list places…"). A loose match would type a place he never approved.
