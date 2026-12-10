# NS-374 (#794): a way out when a form question stops an application

Status: in progress. From the robustness pass of 2026-12-10 (#794), finding 5.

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

Any package stop on a question also offers the exit Paul already has for sites he applies to
himself (NS-393). Northstar sends nothing on this path.

1. `packages/domain`: `QUESTION_STOP_REASONS` lists the nine codes.
2. `packages/db`: `transitionApplication`'s `queued → submitted` check (`stoppedForHand`, plain
   code in the move's own transaction) accepts a newest stop holding `apply_by_hand` or any of
   those codes. The move is still by `user`, reason `applied_by_hand`, `submittedVia: "handoff"`,
   one key per application. An application Northstar is still preparing never matches: its newest
   event is a status move.
3. `apps/web`: an application stopped on questions shows, under its needs links, "Or apply on the
   job site yourself" with:
   - the job's own posting (the timeline's `postingUrl`, through `safeHref`, new tab);
   - "Download your resume for this job";
   - "I applied" (the existing `ByHandActions`).

No migration, no new endpoint. `POST /applications/applied-by-hand` and
`GET /applications/by-hand-resume` already exist; the first now also accepts these stops.

## Tests

- db: "I applied" moves an application stopped on a question (e.g. `too_long`) to submitted.
- db: it still refuses one stopped for another reason (e.g. `no_contact`), and one with no stop.
- web: the exit's posting link shows only for question stops, only with an https posting.
