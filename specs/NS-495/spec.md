# NS-495: Match Lever's location suggestions written with state and country codes

Parent: #794. Follows NS-494. Requirement: APPLY-004.

## Problem

Settings → Answers asks "Where do you live now?" with the hint "Springfield, Ohio, United States".
Lever's location lookup lists places by codes: "Springfield, OH, USA" or
"Springfield, Ohio, OH, USA". NS-494 accepts only the saved words, or the words plus a three-letter
country code, so a place saved the way the hint asks stops every Lever form with that box at
`fill_fields`: "location offered no single match (none)".

## Change

- `leverPlaceForms(approved)` (Node side): for "City, Region[, Country]" where Region is a US
  state, DC, Puerto Rico or a Canadian province or territory (by name or two-letter code), and the
  country, if given, is that region's, gives Lever's spellings closest first:
  `city, st, ccc` then `city, region name, st, ccc`. Anything else gives none.
- `leverPickPlace` keeps NS-494's rule first. Only when no row matches it, it takes the first
  spelling any shown row has exactly; one row with it is the match, two are `several`.
- `leverPlaceSettled` accepts a box holding one of those spellings (hidden field must still name
  the same words, list closed).
- The driver passes the spellings to both helpers.

## Not changed

No containment or prefix matching; the city must be equal. No new pressable target, no key press.
NS-494's existing assertions are unchanged.

## Tests

- `lever-place.test.ts`: spellings for name/code/country forms; none for a city alone, an unknown
  region, a mismatched country, extra parts or an empty part; picks the coded row, never another
  state's or city's row or a longer one; two rows with the spelling stop; saved words still win;
  settled with a spelling.
- `generic-browser.test.ts`: "Springfield, Ohio" against Lever rows clicks the OH row then submit
  once (fails without the fix); only other states offered presses nothing.
