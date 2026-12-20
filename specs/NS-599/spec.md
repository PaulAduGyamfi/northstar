# NS-599: Harden the Ashby/Lever location picker so a geocoder flake doesn't drop the send

Status: in progress (issue #1526, Parent #1257, agent-filed)
Requirements: APPLY-004 (fill from Paul's stored answers), RES-* (fail small)
Rules that apply: `.claude/rules/gateways.md` (Ashby's location box, NS-401; Lever's, NS-494 and
NS-495), ADR-0034, ADR-0003 (no evasion)

## Why
A profile-only send on Ashby or hosted Lever stops at the location box when the site's place
lookup doesn't show exactly one suggestion with the approved place's words at the moment the
driver reads it: a list still filling in, a list for the half-typed words, or a suggestion that
writes the same place another way ("Springfield, OH" saved; "Springfield, Ohio, United States"
shown). Each ends the send at a handoff, though Northstar knew the right answer.

## Behavior
- **The match rule is unchanged.** A row is picked only when it is exactly one row whose shown
  words equal the approved place or one of its spellings (spacing and case aside), it is a plain
  row, and the pick then reads back (Ashby: the box keeps the words and the list closes; Lever: the
  box and the hidden `selectedLocation` name the same place and the list closes). Never
  containment, a prefix, the first or highlighted row, or a key press.
- **Spellings of the same place only.** `placeSpellings(approved)` (new, pure) gives, for a
  "City, Region[, Country]" place whose region is a US state, DC, Puerto Rico or a Canadian
  province or territory (by name or two-letter code) and whose country, if given, is that region's:
  the same city with the region by name or code and the country by name or code, never left out
  (a city and region alone could be another country's) (`springfield, ohio, united states`, `springfield, oh, usa`, `springfield, ohio, oh, usa`, …).
  A row may not spell the country "United States of America": NS-401's test holds that longer row
  to "presses nothing", and this ticket changes no existing assertion. A saved answer may still.
  Every spelling names the same city, region and country; a city alone, an unknown region or a
  country that isn't the region's gives none (only the approved words then match).
  - Lever keeps NS-495's two spellings first (closest first), then the rest.
  - Saved without its country, a place whose region is also a country's two-letter code or name
    ("Richmond, CA" may be Canada; "Tbilisi, Georgia") gets no new spellings: its own words only on
    Ashby, and NS-495's two on Lever as before (security review).
  - The approved words are tried first, then each spelling closest first; the first spelling any
    row has decides, and two rows with it are `several`. Two rows with different spellings of the
    same place give the closer one's row: it is the same place either way (as on Lever, NS-495).
  - Ashby, which writes "City, State, Country" (NS-401), now matches those spellings too, in its
    pick, its settled check and the read-back before the press.
- **A short wait for a list that is still changing.** When the list shows rows but none (or more
  than one) is the place, the driver reads it again `PLACE_SETTLE_POLLS` times (about 2 s) before deciding,
  then clears the box, lets the old list close for one poll, and types the place once more (`PLACE_RETYPES`, 1) and waits again, all
  within the step's own time limit. Only then does it stop as before (`none` or `several`, a
  handoff). A `bad` answer (the box or row isn't the recorded shape) still stops at once.

## Acceptance criteria
- [x] `placeSpellings` gives the same place's spellings for name, code and country forms, and none
  for a city alone, an unknown region, or a country that isn't the region's.
- [x] Ashby: a saved "Springfield, OH" picks the one "Springfield, Ohio, United States" row and the
  send goes on; a row for another state or a longer place still presses nothing.
- [x] Lever: NS-495's spellings still come first; a row in another equivalent spelling is taken.
- [x] A list that first shows no row with the place, then the right one, is picked after the wait;
  one that never shows it stops with `none` after the one re-type, pressing nothing.
- [x] Two rows with the place's words still stop with `several`; a `bad` row still stops at once.

## Failure modes
Nothing new is called: the same box, list and site lookup, read again or typed again. A place that
still isn't offered exactly once stops as today, at a handoff, within the step's time limit.

## Observability
The driver's error says why it stopped, as today (`offered no single match (none|several)`).

## Out of scope
Any looser match (containment, first row, "close enough"); places outside the US and Canada;
changing Paul's saved answer.

## Open questions
None.
