# NS-375: The worker's inbox pass records a dead letter when a step stops, never a clean ran

Status: draft (autonomous lane, ADR-0016; issue #796, parent #794, the robustness audit's item 21)
Requirements: RES-007, OBS-001, INB-001. Rules: ADR-0007, ADR-0040, `.claude/rules/worker.md`

## Why
The worker's Gmail pass (`googleReadsPorts.run`, `apps/worker/src/wiring.ts`) dropped the inbox
run's report. A step that stopped partway therefore read as "ran", with no letter, and Status said
the loop was running. Each of these stops is a step's `*StoppedBy` in `runInboxWith`'s report:
- a poll stopped by Gmail;
- a cursor stored in the future;
- a database failure in the status step;
- a held-back call.

## Behavior
- The port's `run` returns the steps that stopped (`inboxStops`: each `<step>StoppedBy` from the
  report, in run order, with the class name of what stopped it). Interview detection returns
  nothing.
- **A fault:** `readGoogle` records one `google.read_pass` letter for each step stopped by a fault,
  keyed per candidate, kind, step and UTC day (`google.read_pass:<candidate>:inbox:<step>:stopped:<day>`).
  So a step that keeps stopping shows once a day under "Needs your attention", not every 15
  minutes. Its reason is `inbox_<step>_stopped`, after 1 try, worded on Status.
- **A choice:** a step stopped by `HeldBack` (a switch, a breaker or the spend cap, all already on
  Status) or by `RecruiterExtractOff` makes no letter and reads as a clean run (`heldBack`).
- **An outage:** a step stopped by Gmail or the Claude API not answering (`GmailError`,
  `LlmTransportError`) makes no letter, by `funnel inbox`'s own rule, since their breakers already
  show it on Status. It still counts in `stopped`, so the loop reads as trouble.
- **The result:** the pass answers `{ ran: true, stopped, heldBack }`, step names only (it lands in
  Temporal's history). The span's outcome is `stopped`, with the step names.
- **Status:** "What runs in the background" reads a pass with a faulty stop as "Having trouble",
  never "Running".
- **A letter that can't be recorded** fails the pass (retryable), so the retry records it. The
  inbox run is safe to repeat.
- No migration: the reason code is free text, checked by the letter's own pattern.

## Acceptance criteria
- [x] Each faulty step makes one letter per day, and the pass isn't a clean run (test).
- [x] Held-back and turned-off steps make no letter (test).
- [x] An outage makes no letter but reads as trouble (test).
- [x] The worker's port keeps the run's report (wiring test, which fails if it is dropped).
- [x] A letter that can't be recorded fails the pass as retryable (test).
- [x] The loop reads a faulty stop as failed and a held-back one as ran (test).
- [x] Every step's reason reads in words on Status (test).

## Out of scope
Interview detection's own stops (`runInterviewsWith`), and the other audit items (#797–#800).
