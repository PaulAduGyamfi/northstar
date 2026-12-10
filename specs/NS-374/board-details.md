# NS-374 item 30: read every posting on Workday and SmartRecruiters boards, with its details

Status: in progress (autonomous lane, ADR-0016)
Issue: #794 (NS-374, "Robustness bar before add-ons"), item 30 of the 2026-12-10 re-audit
Requirements: SRC-003 (board polling), SRC-012 (freshness), MAT-001 (requirements scored), RES-002
Rules that apply: ADR-0015 (a plain scheduler polls boards), ADR-0003 (public APIs only),
ADR-0007 (fail small), ADR-0016, AGENTS.md (`packages/sources`)

## Why
A Workday board was read only from its first 20 postings, and a SmartRecruiters board from its
first 100. Neither list has a description, and nothing read one posting's details, so every job
from those boards was saved with no requirements: the Fit Score matched nothing on them, and a
board with more postings than one page hid the rest for good.

## Behavior
- **Paging.** `listBoard` reads further pages while the last page was full:
  - Workday: 20 a page (its search's own limit), the same POST with the next `offset`, at most
    `WORKDAY_MAX_PAGES` (10, so 200 postings). A first page's `total`, when given, ends it earlier.
  - SmartRecruiters: 100 a page, `&offset=<n>` on later pages, at most `SR_MAX_PAGES` (10, so
    1,000 postings), ended earlier by `totalFound`.
  - The first page's request is unchanged. A later page that fails ends the paging with what was
    read: the first page's failure still fails the board, as before.
  - Discovery's check of a board it found (`seed.ts`) reads the first page only (`firstPageOnly`):
    it looks for one matching posting and must not cost an unknown board ten requests.
- **Details.** Each posting from these two boards carries a `detail` reference built only from the
  list's own checked fields (Workday's job path, SmartRecruiters' company and numeric id). The poll
  reads details only for a posting it will save (new, and kept by a found board's filter), through
  `readPostingDetail` (`boards/details.ts`, `safeFetch`, the ATS's public JSON):
  - Workday: the job's `wday/cxs/<tenant>/<site>/job/...` JSON (the reader `jobs add` uses).
  - SmartRecruiters: `api.smartrecruiters.com/v1/companies/<company>/postings/<id>`, its job ad's
    description, qualifications and additional information, as text.
  - Only the description is taken; every other field stays the list's, so the dedupe ids and links
    never change.
- **Limits.** At most `MAX_DETAIL_READS` (20) a board a pass. A new posting past that waits,
  unsaved, for the board's next poll (it is still new then). A detail read that fails, or answers
  in a shape we don't know, saves that posting and the board's other new postings this pass
  without a description, so an ATS whose detail answers break never stops jobs being saved.
- **Lease.** The pass's board-poll lease (NS-356) is renewed before each details read; a lease
  another pass took (or one that can't be read) stops the board where it is and ends the pass as
  busy, so two passes never read beside each other.
- **Found boards.** A board Northstar found is still read one page a poll (`firstPageOnly`), so
  boards Paul never picked cost what they did before paging. Paging keeps at most `MAX_POSTINGS`.
- **Breaker.** Only the board read reports to the `source:<ats>` breaker, as before; detail reads
  don't. A failing detail endpoint costs one try a board a pass.
- **Visible.** The `source.poll` span adds `source.details_read`, `source.details_failed` and
  `source.deferred` (counts only).

## Decisions made without Paul
- A new posting past the details limit waits, unsaved, for the next poll; a posting after a
  failed details read is saved without a description. The first keeps every saved job scored;
  the second never drops a job when a details answer breaks (fail small, no silent drop). Its
  cost: a job saved that way keeps no description, since a saved posting is never read again.
- A board Northstar found is read one page a poll, as before paging.

## Out of scope
- Filling in descriptions for jobs already saved without one (before this change, or after a
  failed details read).
- `jobs add` for a SmartRecruiters link still reads its page.
- Workday's and SmartRecruiters' posting liveness (item 31).

## Tasks
- [x] Paging in `boards/list.ts`, with tests.
- [x] `boards/details.ts` and the `detail` reference, with tests.
- [x] The poll reads details within its limits, with tests.
- [x] Docs: AGENTS.md, `.claude/rules/gateways.md`.
