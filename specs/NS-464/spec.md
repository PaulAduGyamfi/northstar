# NS-464: Apply to Apple jobs by hand

Status: in progress (#1179)
Parent: #794 (found by NS-459's fill-only run)
Requirements: APPLY-004
ADRs: ADR-0003 (no sign-in on Paul's behalf), ADR-0048 (the by-hand label fill)

## Why

After NS-460, Apple's job page (`jobs.apple.com`) opens in about 4 s, in a plain browser and
through Northstar's checking proxy alike (a read-only diagnostic, nothing typed or pressed). It
has no application form, only a search form with unnamed fields (the reader refuses it:
`not_a_form`, `unnamed_fields`) and an Apple Account sign-in. Applying to Apple needs Paul's own
Apple Account, which his rules keep for him. NS-393 built "Prepare, you click" for exactly this
case (Google careers, Deloitte).

## Behavior

- `byHandSite` reads any https `jobs.apple.com` URL (default port, no credentials, the host
  matched whole) as `apple`, and `byHandHost` refuses that host. The extension's copy and the API's
  site enum follow, held equal by the parity test.
- An Apple job is then `preparableKind` `by_hand`. Once its resume is ready it stops at
  `apply_by_hand`. The general filler's driver never loads the host. Paul applies on the site
  himself (the extension's label fill, "I applied").
- Nothing else about by-hand jobs changes.

## Acceptance criteria

- `byHandSite` gives `apple` for a `jobs.apple.com` posting. It gives null for `apple.com`,
  `jobs.apple.com.example.com`, http, another port or credentials.
- The extension's copy agrees with the domain rule on every parity URL, Apple's included.
- The general filler's driver refuses a `jobs.apple.com` URL before loading anything.
- An Apple posting is `by_hand` in `preparableKind`.
