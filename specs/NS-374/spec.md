# NS-374 slice: Greenhouse's current board end to end (#794 item 8, the [B] part)

Parent: #794. Requirements: APPLY-001, APPLY-006, RES-006. Rules: ADR-0002, ADR-0003, ADR-0028.

## Why

Greenhouse is the one job site Northstar submits to. Its current board (recorded structure only,
2026-12-02, `packages/gateways/src/apply/test/recorded.ts`, `greenhouseBoard2026`) has:
- fields with ids and no names;
- react-select dropdowns whose list renders only after typing, each with its required stand-in input;
- a `method="get"` form that the page's own script sends.

The driver handles these since NS-316, but only fake pages tested it. The beta test and the
fault tests drive only the older form, with named fields, a native select and `method="post"`.

## What

There is no product change. This slice adds tests only:
- `apps/worker/src/test/ats-pages.ts` serves the current board as a stub on 127.0.0.1, with an
  invented script standing in for Greenhouse's. It posts the answers, then opens the confirmation
  page. The new fault `board: "current"` selects it. `scriptSends: false` drops the script.
- `apps/worker/src/greenhouse-current-board.test.ts` runs the real Chromium through the worker's
  submit activity, the Apply Gateway and the Playwright driver. There are two cases:
  - An approved application is sent exactly once and recorded as `submitted`. A retry replays it.
    Greenhouse receives each answer by field id, including the dropdown's picked label, the
    application's tagged email and the resume PDF.
  - The page's script doesn't send the form. No application reaches Greenhouse (the native submit
    only reloads the posting), and the run ends as a
    `no_confirmation` handoff, never as `submitted`.

## Not in this slice

- What a real dropdown does with its stand-in after a pick. The recording opened none, so the stub
  removes it as react-select's `RequiredInput` does; a stand-in left required and empty would block
  the submit, and the run would end as a handoff.

- A real confirmation page, and the wait after submit. Both need Paul's one real submission
  (#794 item 8 [P]; he agreed to it "when ready"). The confirmation page here is hand-written.
- The native get submit carrying answers: the current board's fields have no names, so it
  carries none. The driver still aborts such a navigation (NS-316); this test doesn't exercise
  that guard.

## Acceptance

- [x] Both cases pass in the real Chromium. They fail rather than skip in CI without one, as the
  beta test does.
- [x] The browser asks for nothing but Greenhouse's own hosts.
- [x] The worker's checks pass.
