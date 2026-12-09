# NS-359: Prep planning counts all-day events and keeps a buffer

Status: in progress
Issue: #721 (agent-filed, Parent: #493)
Requirements: CAL-003, CAL-004 · ADR-0026 (read-only Calendar, fields limited), ADR-0031
Rules that apply: `.claude/rules/gateways.md`, `.claude/rules/db.md`, AGENTS.md product rules

## Why
`funnel prep --busy-from-calendar` reads Paul's calendar for busy time, but the Calendar client
asks only for each event's `dateTime`, so an all-day event (a day off, a trip) is skipped and prep
can land on it. The planner also packs a prep block right against a meeting, with no time to
switch.

## Behavior
- **All-day events.** The client's `fields=` also asks for `start(date)` and `end(date)` (still
  never a description, location or conference link). Interview detection is unchanged: an
  all-day event is still no interview (`listEvents`). A new `listBusy` reads the same window and
  gives each not-cancelled event as busy time: a timed event's start and end, or an all-day
  event's first and last-plus-one dates. `allDayBusy` (`packages/domain`) turns those dates into
  local midnight to midnight in Paul's zone, so a day off is busy the whole day there.
- **Buffer.** `planPrepBlocks` takes `bufferMinutes` (none when left out, so every other caller
  plans as before; `funnel prep` passes `PREP_BUFFER_MINUTES`, 15 by default): a prep
  block starts at least that long after any busy time ends and ends at least that long before
  the next begins. The warm-up is unchanged (it sits a fixed hour before the interview).
  `funnel prep` reads `PREP_BUFFER_MINUTES` (0–120, default 15; a bad value stops the command
  naming it), and `proposeInterviewPrep` passes it through (0–120 by its schema).
- No migration; nothing new is stored. Times only, as before.

## Out of scope
- Reading anything else from an event; free/busy for other calendars.
- A buffer around the warm-up.

## Plan
1. `packages/domain`: `bufferMinutes` in `planPrepBlocks`, `allDayBusy`, tests.
2. `packages/inbox`: the date fields, `listBusy`, tests (fields pinned, the boundary scan).
3. `packages/db`: `bufferMinutes` in `PrepRequest`, passed to the planner, a test.
4. `packages/funnel`: `PREP_BUFFER_MINUTES` in `loadPrepConfig`, `listBusy` and `allDayBusy`
   in `funnel prep`'s calendar read, tests; `.env.example`.
5. Docs: AGENTS.md and the rules.

## Tasks
- [x] A prep block never lands inside an all-day event in Paul's zone.
- [x] A prep block keeps the buffer from busy time on both sides; 0 packs as before.
- [x] Detection still never sees an all-day event; the fields stay pinned.

## Decisions made without Paul
- ADR-0026 item 3 limits the fields to what detection reads. The issue asks for the date fields
  too, so `EVENT_FIELDS` adds `date` inside `start` and `end` and nothing else; the ADR itself is
  unchanged (it is accepted). Paul may want a line in it.
