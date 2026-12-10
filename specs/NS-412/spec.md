# NS-412: say why each prep block landed where it did

Status: in progress
Requirements: CAL-003
Rules that apply: ADR-0031, `.claude/rules/db.md`, `.claude/rules/tests.md`

## Why
Paul asked to know why automated scheduling put each interview prep block where it did (his
review of the system, 2026-12-10; issue #978, parent #794).

## Behavior
- `planPrepBlocks` (`packages/domain`, `interview-prep.ts`) gives one fixed reason per block
  (`PREP_BLOCK_REASONS`):
  - `start_of_hours`: the first quarter hour of working hours that day.
  - `after_busy`: the first free quarter hour after something busy, buffer included.
  - `after_other_block`: right after the other prep block on a shared day.
  - `after_now`: the first quarter hour from now.
  - `first_free`: anything else.

  It also says why blocks are missing (`no_time_left` or `no_free_time`) and why the warm-up is
  missing (`passed` or `busy`). Codes only: never a busy event's title or time.
- The proposal stores them: a nullable `reason` on `interview_prep_block` and nullable
  `missing_reason` and `warm_up_missing_reason` on `interview_prep_proposal`, each held by a CHECK
  to its list (migration 0156). Rows stored before have none and read as before.
- `readPrepPlanView` and the API's `GET /approvals/prep-plan` pass the codes on, and "Show the
  plan" words them (`prepPlanLines`), for example "your first free time after something on your
  calendar, with a 15-minute gap".
- The plan's content hash (`prepPlanContentSha256`) is unchanged: reasons explain a plan, they
  don't change what is written to the calendar.

## Acceptance criteria
- [x] Each reason and each missing reason has a test (`interview-prep.test.ts`).
- [x] A test across clocks falling back between now and the interview keeps 09:00 local.
- [x] A test with back-to-back holds whose gaps are too short for a block and its buffers.
- [x] Migration 0156 stores the codes; `proposeInterviewPrep` writes them; a CHECK refuses an
      unknown code.
- [x] The view and the API pass them on; "Show the plan" words each in plain words.

## Failure modes
None new: the planner is plain code. The CHECKs keep stored codes to the planner's lists; were one ever unknown, the API's answer and the page would refuse the whole plan ("couldn't be read"), never guess. A parity test holds the web's copy of the codes equal to packages/domain's.

## Observability
`interview.prep_proposed` keeps ids and counts; the span adds the missing reason code only.

## Out of scope
Naming the busy event a block follows, or its time: Paul's calendar stays out of storage.

## Open questions
None.
