# ADR-0051 — Pre-fill a general filler handoff by its approved labels

**Status:** Accepted by Paul on 2026-12-18 ("i aprove allll", confirmed by him in the agent's session; NS-535, #1352). Proposed (NS-411, #977; the orchestrator's assignment for Paul's "more robust than
ApplyASAP" goal, 2026-12-10) · **Date:** 2026-12-10 · **Amends:** ADR-0029 (the grant reads an open
handoff's deterministic package, filled by the adapter's field names) and ADR-0048 (the label fill
runs only on sites Paul applies to himself)

## Context
When the general form filler (ADR-0034) stops on a company's own career site, Ashby, Workday or
Oracle, Paul gets a "Finish it yourself" card with no Pre-fill. ADR-0029's read serves only a
deterministic package, and the extension fills only the field names the deterministic adapters
know. So Paul retypes answers he already approved in To approve, on a page Northstar has read.

The general filler's package holds what Paul approved: the first page as read, its labels, and
each mapped field's resolved value (ADR-0034 item 5). ADR-0048 already fills by exact label on
sites Paul applies to himself, with a checked in-page filler.

## Decision
The handoff grant (ADR-0029) also serves a general filler handoff, as labelled values.
- **What it gives.** Only:
  - the package's contact details;
  - each first-page mapped value whose page field has a label and is a text box, text area,
    list or radio group, by that label.

  Never a file, a checkbox group, a combobox, a later-page value (no label for it is known), the
  account's email or password, or the apply URL beyond its host.
- **The checks.** The read (`readHandoffFill`) makes `readHandoffPackage`'s checks, at the moment of
  each read:
  - the handoff is the candidate's own and open;
  - it isn't a stop where the form may have gone out. For a general filler run that means any
    recorded press: page 1 may have gone before a challenge or a later page's question, so its
    answers are never filled again;
  - it isn't an account step's stop, where no form has opened;
  - the stored package hashes to the content the Gate pinned (`genericPackageSha256`) and is the
    handoff's application;
  - `verifyApproval` holds for it now.

  The grant is ADR-0029's: random, hashed in memory, one handoff, single use, 2 minutes. Its read
  writes `handoff.prefilled` (ats `generic`, a count) before serving, and serves nothing without it.
- **Where it fills.** The server names the place: `fillAt`, the apply URL's host and, on Ashby's
  host (which serves every company), the posting's own path. The extension fills only a tab that
  is https on the default port with no credentials, on exactly that host and under that path. It
  re-checks both inside the page before touching anything.
- **How it fills.** Through ADR-0048's `fillByLabel`, unchanged: an exact match of the normalized
  label, in the main frame only. It never fills a box already typed in, a password, file, hidden
  field, checkbox or button, or a label sent with two values. It never clicks and never submits.
- **Paul always presses Submit.** As with every pre-fill, nothing goes out under his name without
  his own click on the site.

## Alternatives considered
- **No Pre-fill for these sites (today).** Paul retypes approved answers. That is slow, and the
  slowness is what this ADR exists to fix.
- **Fill by the package's locators.** The locators are the employer's names, ids or position
  paths, read once by Northstar's own reader. The same page in Paul's browser may number things
  differently, and a position path could land a value in the wrong box. Labels are what Paul
  approved and saw.
- **Serve later-page values by guessed wording.** No label was ever read for them, so a near
  match could put an approved value under another question. They are left for Paul.

## Consequences
- The extension token's one grant-gated read now also returns general filler values. It is still
  behind a grant from Paul's session, so a token alone reads nothing.
- Values typed into the site's page can be read by its scripts, as when Paul types them himself.
  Only what he approved for that site is sent, and only to its own host.
- A site that changed a label since Northstar read it gets that field left blank: safer than a
  near match.
- Host-only scoping trusts the host to be one company's site. Ashby's shared host is held to the
  posting's path. Another shared host the general filler accepts (a form builder, say) is held only
  to the host, so the code Paul pastes there is the remaining guard. A later change may pin every
  fill to its apply URL's path.
- A general filler run that pressed anything, even only an account page before the form, offers
  no fill afterwards. That fails safe: Paul types it himself.
