# NS-336: Show and approve an any-career-site application in To approve

Status: approved (autonomous lane, ADR-0016; parent #560, issue #651, filed at the orchestrator's request)
Requirements: APPLY-003, APPLY-004 · ADR-0002, ADR-0017, ADR-0034
Rules that apply: `.claude/rules/db.md`, `.claude/rules/web.md`, `.claude/rules/gateways.md`.

## Why
NS-316 files an application for any career site as a general filler package
(`generic_application_package`). The Queue has no view of one, so `POST /approvals/decide` refuses
to approve it (`missing_package`, `missingPackages`). Paul can only turn it down, and the general
filler can never send.

## Behavior
- **Read** (`packages/db`, `generic-package-read.ts`, read-only, the candidate's own request):
  `readGenericPackageView` gives, for a request with a stored generic package:
  - the site the details go to: the apply URL's host only (ADR-0034 item 5: the Queue shows it on
    its own line and says approving gives these values to that site), never its path or query;
  - whether approving also creates or signs in to an account there (the mode only, never its email);
  - each mapped first-page field in page order: the field's label (null when the page gave none
    it could show), whether it is required, and what fills it. For a contact or resume key that is
    the key's name only, never the value. For a setting or answer it is the value Paul approves.
  - each later-page value: its key in the same way, and how many fields it may fill.

  It never returns the contact details, the resume file, the full apply URL, a locator or the
  account's email.
- **The resume:** `readPackageResume` also finds a generic package's resume (by the same
  `resume.sha256`), so "Show the resume" works on a generic request too.
- **Approving:** `missingPackages` no longer lists a request with a stored generic package. So
  `POST /approvals/decide` approves one, and still refuses a request with neither
  (`missing_package`). A generic request is approved only on its own card, never in a batch
  (`approve_alone_site`, through `genericPackageRequests`), so Paul has read which site gets his
  details. `GET /approvals` gives each such request its site and account step (`site`, through
  `genericPackageSites`), so the card shows them without a click; a failed read fails the queue
  rather than show such a card without its site. The host is sent whole, never through
  `postingText` (which cuts at 200 characters: the end of a host says who owns it), checked as
  `[a-z0-9.-]{1,253}`. A stored package whose site can't be shown (it doesn't parse, or its host
  holds anything else) fails small: its `site.host` is null, the card says it can't be approved
  here, and approving it, even alone, is `missing_package`; the rest of the queue still shows.
- **Account steps wait:** a generic package with an `account` part stays in `missingPackages`
  (only turned down) until the Queue words ADR-0039 item 1's account sentence; its card says it
  would make or sign in to an account there and that this can't be approved here yet.
- **API** (`GET /approvals/generic-package?requestId=`, session only, `apps/api/src/approvals.ts`):
  labels go through `postingText`, the employer's untrusted text. A contact field reads as which
  detail (`firstName`, `lastName`, `email`, `phone`), the resume as `resume`, and a value as
  text. `404 not_found` when no generic package is stored.
- **Web** (To approve): "Show the answers" on an application reads `GET /approvals/package`, and
  on its 404 reads the generic view instead. It is shown as plain text through `genericLines`
  (`src/generic-package.ts`):
  - "Job site: <host>" on its own line, then "Approving gives the details below to this site.";
  - a line when approving also makes or signs in to an account there;
  - each box as `"Label": value`, the site's label in quotes, with "your email address" or "your
    resume" for a contact or resume key, and "A box with no label" when it has none;
  - "May also be used on later pages:", each value with how many fields it may fill.

  It has no Edit: editing a generic package needs its own spec.
- The Gate and its policies don't change. Every generic value is `new`, so only Paul approves.

## Acceptance criteria
- [ ] A synthetic generic request: the read gives labels, keys and values, never contact values,
      locators or the URL (test).
- [ ] `missingPackages` lists a request with neither package and not one with a generic package
      (test); approving a generic request goes through the Gate.
- [ ] `readPackageResume` reads a generic package's resume (test).
- [ ] The API answers the view field by field, with labels through `postingText` (tests).
- [ ] The page words it, and the plain-words and readability tests pass.
- [ ] AGENTS.md and the rules describe it.

## Failure modes
A stored generic package that doesn't parse throws (as `readPackageAnswers` does), which the API
answers as an error, never as an empty view.

## Observability
None new: a read. Approving writes the Gate's own events.

## Out of scope
Editing a generic package; showing the first page's options or the account part; the driver.

## Open questions
None.
