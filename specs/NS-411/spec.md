# NS-411: every handoff says which kind of stop it is, and a general filler handoff can be pre-filled

Status: draft
Issue: #977 (agent-filed, Parent: #794)
Requirements: APPLY-006 (needs your hands), ACC-007, VER-006, UX-020 (plain words)
Rules that apply: ADR-0002, ADR-0003, ADR-0029, ADR-0030, ADR-0034, ADR-0039, ADR-0048 and the
new ADR-0051 (Proposed); `.claude/rules/extension.md`, `gateways.md`, `db.md`, `web.md`, `tests.md`

## Why
Paul's goal is to be more robust than ApplyASAP. When Northstar stops and hands an application to
him, the card should say plainly why, and let him take over in one click. Today:

- Several stops read alike. A verification email that never came or couldn't be read, on a job
  site's sign-up or sign-in, is recorded as `account` and reads "an account sign-up". A changed
  page and a browser that stopped are each one short phrase with no next step.
- A general filler handoff (a company's own career site, Ashby, Oracle, Workday) has no Pre-fill.
  The extension's fill knows only the deterministic job sites' field names, and the grant's reader
  serves only deterministic packages. So Paul retypes answers he already approved.

## Behavior

### 1. One kind per card, in plain words
`handoffCards` gives each card a `kind`, a title naming it and one lead sentence saying what to
do. The kinds:

| Kind | Reasons | Title | Next step |
|---|---|---|---|
| `answers` | `unmapped_required` | The form asks questions Northstar has no answer for | the questions listed, then "Save answers for next time" |
| `code` | `mfa` | The site sent a code or a link by email | find it in your email and enter it on the site |
| `account` | `login`, `account` | The site wants you to sign in or make an account | the account step's lead and password link, as before |
| `person_check` | `captcha` | The site wants to check you're a person | Northstar never answers these: pass it yourself |
| `page` | `form_changed`, `driver_error` | The page changed, or Northstar couldn't read it | "See what the browser saw" |
| `maybe_sent` | `no_confirmation`, `outcome_unknown` | It may have been sent | check the site or your email first |

A `maybe_sent` card where submit was never pressed gets neither the check-first line nor a
lead: nothing went out. Pressed or not changes only the `maybe_sent` warning, as before (`driver_error` with a press keeps
"check before you send it again"). An unknown reason reads "a step only you can finish".

The gateway now records the account steps' `verify_email` (a verification email it couldn't
finish) as `mfa`, not `account` (`accountStop`, `src/apply/generic.ts`). Oracle's sign-in keeps
`account`: there the emailed code is the sign-in itself, which "sign in" already says.
A stop at the account stage stays at that stage, so "My account is ready" is still offered. No
new reason code and no migration: `mfa` is already in `NEEDS_HUMAN_REASONS` and
`HANDOFF_REASONS`.

### 2. Pre-fill for a general filler handoff (ADR-0051)
- **The reader.** `readHandoffPackage` (`packages/db`) reads a generic handoff too, with the same
  checks: the handoff is the candidate's own and open, not one that may have gone out, the
  package hashes to the pinned content (`genericPackageSha256`), it is the handoff's application,
  and `verifyApproval` holds now. For a generic package it answers `kind: "by_label"`:
  - the package's contact;
  - `entries`: each first-page mapped field whose page field has a label and is a text box, text
    area, list or radio group, as `{ label, value }`. Never a file, checkbox group or combobox,
    and never a later-page value, which has no label on the page Northstar read;
  - `fillAt`: where it may fill. That is the apply URL's host and, on Ashby's shared host
    (`jobs.ashbyhq.com`), the posting's own path (`ashbyPageOf`). It is worked out on the
    server, so the extension copies no rule.

  A deterministic package answers as before (`kind: "package"`).
- **The grant.** `POST /handoffs/prefill-grant` is unchanged: it issues one only when the read
  would serve.
- **The read.** `POST /handoffs/package` consumes the grant first and writes `handoff.prefilled`
  (ats `generic`, the entry count) before serving. It answers the deterministic shape as before,
  or for a generic package `{ fill: "by_label", handoffId, applicationId, fillAt, contact,
  entries }`.
- **The card and the server.** Pre-fill is offered on a generic handoff too, but never in these
  cases:
  - at the account stage (`AccountStage`, `409 account_step`: nothing to fill yet);
  - where the form may have gone out (as before);
  - for a general filler run with any recorded press (`MayHaveGone`). Page 1 may have gone before
    a challenge or a later page's question (the security review).

  The server refuses each case too, not only the card.
- **The extension.** `runPrefill` routes a `fill: "by_label"` answer to the label fill. The tab,
  read again after the network wait, must be https on exactly `fillAt.host`, and under
  `fillAt.pathPrefix` when one is given. Then `fillByLabel` (ADR-0048's, unchanged) runs in that
  tab's main frame with the contact under its fixed labels plus the entries, and re-checks the
  host and path in the page. It never clicks or submits, never fills a password, file, checkbox
  or a box already typed in, and never fills a label sent with two values.

## Acceptance criteria
- [ ] Each reason maps to its kind, title and lead; an unknown reason reads as a step only Paul
      can finish (web tests).
- [ ] Every card sentence passes the plain-words and readability tests.
- [ ] An account step's `verify_email` hands off as `mfa` at the account stage (gateway test);
      other account stops are still `account`.
- [ ] `readHandoffPackage` serves a generic handoff's labelled first-page values and `fillAt`. A
      file, checkbox or combobox field, or one with no label, is left out. A closed, may-have-gone,
      changed or unapproved generic handoff is refused with the same codes (db tests).
- [ ] An Ashby handoff's `fillAt` holds the posting's path; any other host has none (db test).
- [ ] The read writes `handoff.prefilled` with ats `generic` before serving, and serves nothing
      when that write fails (api tests).
- [ ] The card offers Pre-fill on a generic form-stage handoff, not on an account-stage one, and
      not where the form may have gone (web test).
- [ ] The extension fills by label only on `fillAt`'s host and path. It refuses another tab with
      nothing filled, and a page that moved is untouched (extension tests).
- [ ] The extension's plain-words test and the gateways' and domain's parity tests still pass.

## Failure modes
- **Package unreadable** (no longer parses or hashes): `changed`, nothing served.
- **Approval no longer live:** `not_approved`.
- **Event write fails:** `503 prefill_unrecorded`, nothing served, and the grant is used.
- **Wrong tab, or the page moved:** nothing is filled, and the popup says so.
- **No field matches:** "Northstar found no questions here it knows the answer to."

## Observability
- `handoff.prefilled` now also carries ats `generic` (ids and counts only).
- The `api.request` span's `northstar.prefill.outcome` is unchanged.
- The account and Oracle spans keep their own reason (`verify_email`); only the handoff's reason
  becomes `mfa`.

## Out of scope
- Later-page values (no label is known for them).
- Comboboxes and checkbox groups.
- The push wording (already per reason).
- A new migration.

## Decisions made without Paul
- **The kinds are the card's own grouping**, not a new stored code. Reasons stay as recorded.
- **An account step's `verify_email` becomes `mfa`.** It is a code or link sent by email, which is
  what the card for `mfa` now says. Oracle's stays `account`, so no Oracle test changes.
- **One existing gateway test's input changed.** "hands every other account stop … off as
  account" used `verify_email` as its example. It now uses `sign_in_failed`, with the same
  assertion, and a new test pins `verify_email` → `mfa`.
- **Only first-page values, by the labels Paul approved.** Later pages' values have no label
  Northstar has seen, so they are never sent.
- **Ashby is held to the posting's path.** Its host serves every company.
