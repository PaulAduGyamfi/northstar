# NS-494: Pick Lever's location suggestion for the approved place

Parent: #794 (via NS-493 #1243). Requirements: APPLY-004, APPLY-006, ADR-0034, NS-401 (Ashby's
place picker, the pattern followed).

## Problem

An employer's Lever form stopped at `readback_values` ("location doesn't hold its approved value"). A
read-only probe (made-up places, nothing pressed) showed Lever's "Current location" box is a place
lookup: a pasted value opens no suggestions, the page clears the box when it loses focus unless a
suggestion was picked, and a pick writes the place as Lever names it ("Austin, TX" becomes
"Austin, TX, USA") into the box and into a hidden `selectedLocation` field. The driver typed the
value in one fill, so every Lever form with this box stopped.

## Change

- `packages/gateways/src/apply/browser/lever-place.ts` (in-page, self-contained):
  `leverPlaceBox` (one text input `location` with class `location-input` and one hidden
  `selectedLocation` in the form), `leverPickPlace` (the one shown suggestion that is the approved
  place; never the first row by default; `none`/`several`/`bad` otherwise), `leverPlaceSettled`
  (box and hidden field name the approved place, list closed), `isApprovedPlace`.
- The approved place: the same words (spacing, case and look-alike forms aside), or those words
  followed by `, ` and Lever's three-letter country code. Never containment or a prefix.
- Driver: on `jobs.lever.co`, a `text` fill into that box clears it, types a key at a time
  (`pressSequentially`, new optional `DriverLocator` method), clicks the one matching row with a
  real pointer (row count checked again first), and waits for the pick to take. Read-back for that
  box checks the pick took, instead of equal text.

## Acceptance

- The driver types the place key by key, clicks only the matching row (not the first), and presses
  submit once.
- No matching row, two matching rows, or a row inside something pressable: nothing is clicked and
  the fill stops.
- Typed words alone, a hidden field naming another place, or an open list never pass read-back.
- Driver tests fail without the change.

## Decisions

- The sent place may add Lever's country code to the approved words ("…, USA"). It names the same
  place Paul approved; any other difference stops the fill. Recorded in the PR.

## Out of scope

- Lever forms on other hosts (`jobs.eu.lever.co`): none seen yet.
