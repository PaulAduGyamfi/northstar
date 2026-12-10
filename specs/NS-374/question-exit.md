# NS-374 (#794): a way out when a form question stops an application

Status: implemented. From the robustness pass of 2026-12-10 (#794), finding 5.

## Problem

A required question Northstar can't answer stops the package for good. The codes are
`not_matched`, `no_bank_answer`, `too_long`, `not_a_choice`, `missing_slot`, `unsafe_company`,
`no_setting`, `no_qualifier` and `form_mismatch`.

- Settings and typed answers fix some of these. Agent 4's `ns-374-unmatched` drafts the required
  free-text questions the bank can't match.
- Nothing fixes an answer too long for the box, a choice the form doesn't list, a slot the
  answer can't fill, an unsafe company name or a choice field.
- The application stays `queued` and is re-run daily with the same stop. There is no card, no
  "I applied" and no link to the posting.

## Change

A package stop on a question Northstar can't fix with what is stored now also offers the exit Paul already has
for sites he applies to himself (NS-393). Northstar sends nothing on this path.

1. `packages/domain`: `NO_FIX_QUESTION_REASONS` lists `too_long`, `not_a_choice`, `missing_slot` and
   `unsafe_company`. `mayApplyByHand(reasons)` is true for `apply_by_hand` or any of them.
2. `packages/db`: `transitionApplication`'s `queued → submitted` check (`stoppedForHand`, plain
   code in the move's own transaction) uses `mayApplyByHand`. The move is still by `user`, reason
   `applied_by_hand`, `submittedVia: "handoff"`, one key per application.
3. `apps/web`: such an application shows "Or apply on the job site yourself" with:
   - the job's own posting (the timeline's `postingUrl`, through `safeHref`, new tab);
   - "Download your resume for this job";
   - "I applied" (the existing `ByHandActions`).

The other question codes (`not_matched`, `no_bank_answer`, `no_setting`, `no_qualifier`,
`form_mismatch`) stay Northstar's to finish: settings, typed answers and agent 4's drafts clear
them, and showing the job site then could send the application twice. An existing page test
already holds that: no posting link for such a stop.

Remaining risk (reviewer): a later setting, a newer banked answer or a changed form can still clear
one of these four, and the starter's daily rerun then prepares the application again. If Paul
applied on the site and never pressed "I applied", that new round waits in To approve (or a
"Strong matches" rule could approve it). The section tells him to press "I applied" as soon as he
sends it (`APPLY_YOURSELF_HINT`). A `no-fix-parity.test.ts` holds the web copy of the codes equal
to the domain's.

Left open: a choice field with no banked answer shares `no_bank_answer` with a free-text one, so
the page can't tell them apart. It stays a dead end until the stop says which kind it is.

No migration, no new endpoint. `POST /applications/applied-by-hand` and
`GET /applications/by-hand-resume` already exist; the first now also accepts these stops.

## Tests

- domain: `mayApplyByHand` allows `apply_by_hand` and each of the four codes, and refuses
  `no_bank_answer`, `not_matched`, `no_setting`, `no_contact` and an empty stop.
- db: "I applied" moves an application stopped on `too_long`/`not_a_choice` to submitted; it refuses
  one stopped on `not_matched`/`no_bank_answer`, and one whose question stop a newer stop replaced.
- web: the exit shows only for those four codes, the posting link only when it is https, and the
  page renders the posting, the resume download and "I applied" for `not_a_choice`.
