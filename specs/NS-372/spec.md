# NS-372: Fault-injection test of the whole application loop

Status: slices 1 and 2 built
Requirements: RES-005, RES-006, RES-007 (fail small, safe to repeat, dead letters), APPLY-007
Rules that apply: ADR-0007 (fault isolation), ADR-0002 (Gate), `.claude/rules/worker.md`,
`.claude/rules/tests.md`

Issue: #791 (Parent #493).

## Why

The beta acceptance test (`apps/worker/src/beta-e2e.test.ts`, NS-332) proves the loop works when
nothing goes wrong. Paul needs the same loop proven when things do go wrong: every fault ends
visibly, nothing goes out twice, and the work finishes once the fault clears.

## Behavior

A new test file in `apps/worker` drives synthetic jobs through the same real paths as the beta
test (board poll, starter, pipeline activities, the Gate, the decision relay, the submit activity
and the Apply Gateway) on PGlite. Only the ATS and Temporal are fakes. It injects one fault at a
time and checks three things for each:

1. **It ends visibly**: a dead letter, a handoff, a breaker or switch Status shows, or a feed
   line. Never a silent drop.
2. **Nothing is sent twice**: exactly one submission per approved round, counted at the fake ATS.
3. **It recovers**: once the fault clears, the loop finishes, and the work goes out at most once.

The test is a test only. Any real bug it finds gets its own `agent-filed` issue, and the test is
never weakened to pass.

## Slices

- **Slice 1 (this one): no browser.**
  - A shared harness under `src/test/` (excluded from the build): the synthetic profile and
    board, the fake ATS APIs with a fault switch, and the fake Temporal, as the beta test builds
    them.
  - Faults:
    - The board read answering 5xx or not answering (counts against `source:greenhouse:found` or
      `source:greenhouse`, opens it after 5, Status shows it, the poll finishes once it answers).
    - The form read answering 5xx (the pipeline step fails and retries; nothing is filed until
      it answers, then exactly one package).
    - A paused `source:greenhouse` (nothing read while off; read once on).
    - The same approval signal relayed twice (one signal, one run).
    - A posting that closes before submit (`PostingClosed`, nothing claimed, the application
      withdrawn and its request closed).
    - `auto_apply` and `adapter:greenhouse` paused (`HeldBack`, nothing claimed, the
      submission goes out once they are on again).
- **Slice 2: the submit, in real Chromium** (as the beta test; fails rather than skips in CI
  without one):
  - A form that changes after Paul approves (`form_changed`, nothing typed, a handoff).
  - A worker crash mid-submit (a retry finds the live claim, `InProgress`; the stale sweep
    closes a dead claim as `outcome_unknown`, which opens a handoff).
  - The ATS's submit answering 5xx or not answering (counted against `ats:greenhouse`).
- **Model calls held back** (the spend cap or the `anthropic` breaker): the loop's one model call
  is answer drafting. It goes in slice 2 or 3, with a stub gateway, if the drafting path can take
  one without a real key; otherwise the issue gets a note saying why it isn't covered.

## Acceptance criteria (slice 1)

- [x] Each slice-1 fault has a test that checks all three points (visible, once, recovers):
      `apps/worker/src/loop-faults.test.ts` over `src/test/loop-harness.ts`. The paused switches'
      recovery is shown up to the browser (the submission is claimed and the browser asked for
      once); that it then goes out once is slice 2's, in a real browser.
- [x] No real network, model or ATS; synthetic data only. The browser launcher refuses, so a
      fault that reached a browser would fail the test.
- [ ] `checks` is green.
- Found no bug in slice 1.

## Acceptance criteria (slice 2)

- [x] In the real Chromium (`apps/worker/src/loop-faults-browser.test.ts`, the stub ATS's pages in
      `src/test/ats-pages.ts`; it fails rather than skips in CI without a browser):
  - A pause (`auto_apply`) carried through: held back with nothing sent, then sent exactly once,
    and a retry replays it (the stub receives one application).
  - A form that asks a new required question after approval: `unmapped_required` (NS-361), nothing
    typed or sent, a handoff, a retry replays it, and Paul's "I submitted it" closes it.
  - The submit answering 503: `no_confirmation`, a handoff, received once, a retry never resends.
  - The submit never answering: a step timeout (`driver_error`) counted against `ats:greenhouse`,
    a handoff, received once and never resent.
  - A worker that dies mid-submit: a retry meets the live claim (`InProgress`), the stale sweep
    closes it as `outcome_unknown` with a handoff, and nothing is sent.
- Found: the issue expected a 5xx on submit to count against the ATS's breaker. By design it
  doesn't (NS-206: a page the ATS served is the ATS answering; only a timeout counts), and the test
  pins that design. No bug.
- Still open for a later slice: a model call held back by the spend cap or the `anthropic`
  breaker (answer drafting needs a stub gateway without a real key).

## Failure modes

The test itself touches nothing outside the process: PGlite, a fake `FetchDeps` and a fake
Temporal port.

## Observability

None added. The test reads the feed, dead letters, breakers and switches the code already writes.

## Out of scope

- Changing product code, unless a bug is found. Such a bug gets its own issue.
- Temporal's real server (the worker's `temporal.test.ts` covers restarts and retries there).

## Open questions

- None yet.
