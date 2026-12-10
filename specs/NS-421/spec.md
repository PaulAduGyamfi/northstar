# NS-421: To approve puts the most urgent cards first

Issue #1006 (Parent: #794). Paul, 2026-12-10, asked "Should I add urgency ordering, with fresh
postings and time-sensitive items first?": "Sure".

## What

Inside each To approve group from NS-419, cards are ordered by urgency, from plain code over
stored facts only:

1. Prep plans for an interview in the next 48 hours, the soonest first.
2. Replies to an email the company sent in the last 24 hours, the newest email first.
3. Applications for a posting under 24 hours old (posting date, else first seen), the freshest
   first, then the better fit score.
4. Everything else, newest request first, as before.

The one-by-one card also starts with the most urgent card (`urgentFirst`); with none urgent it is
the same card as before. Paul's pick and a notification's request still come first.

Each urgent card shows a chip in words: "Interview in 5 hours", "Company wrote 2 hours ago",
"Posted 3 hours ago".

## Rules that apply

- The groups, approve-alone and show-first rules are unchanged; ordering never changes what may be
  approved (ADR-0002, ADR-0017). No Gate change, no migration.
- Plain code decides urgency (AGENTS.md "Code decides, the model drafts").
- UX-014: every mark has a why (the chip is the reason).
- Plain words and readability (`.claude/rules/web.md`).

## Plan

- `packages/db`: `readRequestUrgency` (read-only, candidate-scoped): a prep plan's filed-for
  interview start, a reply's linked email's received time, an application package's job posting
  time (else first seen) and newest fit score, for either package table.
- `apps/api`: `urgencyOf` (`approval-urgency.ts`) classifies against the server's clock;
  `GET /approvals` items gain `urgency` (`reason`, `at`, `fit`) or null. A failed read leaves
  every card not urgent, never failing the queue.
- `apps/web`: `urgencyOrder` sorts within each group (`groupRows`), `urgencyChip` words the chip
  from the browser's clock; the card and rows show it as a badge.

## Tasks

- [x] db reader and its PGlite tests.
- [x] API field, its unit tests and endpoint tests.
- [x] Web sort and chip, unit tests (the order is held by `urgencyOrder`'s test).
- [x] AGENTS.md and `.claude/rules/web.md`.
