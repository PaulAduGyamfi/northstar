# NS-570: Surface warm paths and the outreach flow in the queue

Status: in progress (autonomous lane)
Parent: #1359 (NS-538) → #1257 · Issue: #1445
Requirements: OUT-003 (warm paths), OUT-004 (outreach notes)
Rules that apply:
- ADR-0002: the Approval Gate is unchanged.
- ADR-0004: provenance is unchanged.
- ADR-0077: nothing loads LinkedIn.
- ADR-0082: imported people are other people's data.
- ADR-0085: outreach.
- `.claude/rules/web.md`: plain words, no sources on screen, never `.primary` on a per-item form.

## Why
The people Paul knows at a company (NS-531) show only on a job's or an application's own page.
A queued job with someone he could ask for a referral can sit unnoticed in the queue.

## What the code does today (read before planning)
- `networkReads(...).atJob` counts the people at one job's company, and `atApplications` does so
  per company of his open applications. Both use `readPeopleAtJob` (company key or a saved company
  domain).
- `POST /outreach/draft` drafts a note to a **target**: a person Paul already picked for an
  application, with an email address he typed or a guess at a saved domain. Imported contacts never
  store an address (ADR-0082). So a contact found in the queue can't be drafted to in one press.
  The flow starts on the application's "People to write to" section (`#outreach-people`), where he
  picks the person and the address.

## Behavior
- **API:** `GET /network/queue` (session, read-only) answers, for each of Paul's applications in
  the queue, the job id and how many people he knows at its company. It reuses `readPeopleAtJob`
  with one read per company, and stores nothing new (no column, no migration). It answers counts
  only: no names. A failed read is a 503, and the page then shows no flags.
- **Queue view (Applications → Queue):** a row with people Paul knows shows "You know N people
  there". While outreach drafting is on (`GET /outreach/drafting`), it also shows a link, "Ask them
  first", to that application's "People to write to" section. With drafting off there is no link.
  Nothing drafts, files or sends from the queue.

## Acceptance criteria
- [x] A queued application whose company has people Paul knows gets its count; one with none gets
  nothing.
- [x] The endpoint is session-only and answers ids and counts only.
- [x] The queue row shows the flag; the link shows only while drafting is on and points to the
  application's `#outreach-people`.
- [x] No job-source word appears (`no-sources.test.ts`); plain words pass.
- [ ] Reviewer and security-reviewer on the PR.

## Limits (known, not fixed)
- Counts cover the statuses the Queue view lists (queued, being prepared, waiting for an OK,
  stopped for Paul), at most `COMPANIES_LOOKED_AT` (30) companies.
- Applications whose companies share a key are counted once, with the first one's job. A job at a
  company row with other saved email domains may get a slightly different count than its own page.
- Flags are read when the page loads. A row the Queue view adds on a later poll gets its flag on
  the next load.

## Out of scope
- Drafting from the queue in one press: it needs a picked person and an address, which only the
  application's page asks for.
- Any stored warm-path flag.
