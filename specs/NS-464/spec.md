# NS-464: Handle a careers site that requires personal sign-in

Status: in progress (#1179)
Parent: #794 (found by NS-459's fill-only run)
Requirements: APPLY-004
ADRs: ADR-0003 (no sign-in on Paul's behalf), ADR-0048 (the by-hand label fill)

## Why

After NS-460, a careers page opened in about 4 s in both a plain browser and through
Northstar's checking proxy. The diagnostic was read-only. The page had a sign-in prompt and
a search form with unnamed fields (`not_a_form`, `unnamed_fields`). Applying requires a
personal account, so the site follows NS-393's "Prepare, you click" flow.

## Behavior

- `byHandSite` reads any https `jobs.apple.com` URL (default port, no credentials, the host
  matched whole) as `apple`, and `byHandHost` refuses that host. The extension's copy and the API's
  site enum follow, held equal by the parity test.
- An Apple job is then `preparableKind` `by_hand`. Once its resume is ready it stops at
  `apply_by_hand`. The general filler's driver never loads the host. The applicant finishes
  on the site with the extension's label fill and records "I applied".
- Nothing else about by-hand jobs changes.

## Acceptance criteria

- `byHandSite` gives `apple` for a `jobs.apple.com` posting. It gives null for `apple.com`,
  `jobs.apple.com.example.com`, http, another port or credentials.
- The extension's copy agrees with the domain rule on every parity URL, Apple's included.
- The general filler's driver refuses a `jobs.apple.com` URL before loading anything.
- An Apple posting is `by_hand` in `preparableKind`.
