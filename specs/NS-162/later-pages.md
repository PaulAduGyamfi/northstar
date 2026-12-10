# NS-162 (#113), item 2 slice 1: drive a general filler form's later pages

Status: approved (autonomous lane, ADR-0016; Paul's issue #113; the orchestrator chose this order
on 2026-12-10, with Paul's blanket OK: "No more waiting for me I approve all bash commands and
anything that needs approval")
Requirements: APPLY-003, APPLY-006, APPLY-008, APPLY-012
Rules that apply: ADR-0034 item 6 (multi-page forms), ADR-0002, ADR-0003, NS-255, NS-256,
NS-389, `.claude/rules/gateways.md`, `.claude/rules/worker.md`

## Why
Many application forms run over several pages. Today the general filler fills page 1, presses its
one submit-type button and hands every page after it to Paul (`no_confirmation`), even when the
next page only asks for values Paul already approved. ADR-0034 item 6 says how later pages are
filled. The package schema, the Gate and To approve already hold the approved later-page list
(`laterPageValues`), but nothing drives a later page yet.

## Behavior
- **The driver sees later pages.** After a press, the generic driver reads the page again. A form
  on the apply host comes back as a form (`kind: "form"`) and becomes the open form for the next
  press, under the same reads and checks as `open`. Anything else is reported as before.
- **Mapping is a port.** `ApplyPorts.mapLaterPage` is optional; unbound, nothing changes. Given the
  package's application, the page and the approved list with each key's uses so far, it answers
  the fills and the required fields it couldn't fill. The worker binds it to
  `mapLaterPage` in `packages/pipeline`:
  - code's own label reading (`codePicks`) and `checkFieldMap` over the stored context;
  - a field is kept only when its key is in the approved list;
  - its value is exactly the approved value (a choice only an option equal to it; no Yes/No
    first-word pick on later pages, item 6);
  - each key fills at most one field a page and at most its `maxUses` in the whole run.
- **The run goes page by page** (`driveGeneric`), up to `MAX_GENERIC_PAGES` pages in all. A later
  form is pressed only when:
  - it isn't a page already pressed (its field-list hash), nor page 1 back with any of its controls
    (a validation error that adds a field);
  - every required field mapped;
  - at least one field takes a value from the list;
  - the gateway's own check of the mapper's answer passes (`laterMapProblem`: every key listed,
    every value exactly the listed one, once a page, within `maxUses`, and `mapProblems` clean).
    A breach is our bug, so nothing is pressed and it hands off as `driver_error`.

  So a page asking nothing from the list (a "talent community" or newsletter box on a thank-you
  page) is never pressed.
- **Each press is recorded first** (`recordSubmitPressed`, a repeat stores nothing), as on page 1.
- **The whole run has one time budget.** `GENERIC_RUN_BUDGET_MS` is 8 minutes from the claim (the
  account steps included), below the activity's 10 minutes and the 15-minute claim lease. Each step
  gets what is left of it, and the budget is asked before a press is recorded. Once it runs out the
  run presses nothing more and hands off as `driver_error`. A step the budget cut short, or a slow
  mapper (our storage), never counts against the host's breaker.
- **Ashby stays one page.** NS-373's recordings show no second Ashby page, so the driver reads
  nothing after Ashby's press as a later form. The read after any press leaves the span's
  `form_problem` alone (it means only "the opened form was refused").
- **Endings are handoffs, as today:**
  - a challenge is its own;
  - a page that isn't a form, page 1 shown again, or the page limit reached is `no_confirmation`;
  - a later page with required fields that didn't map is `unmapped_required`, with those fields'
    names;
  - a later page that takes nothing from the list is `no_confirmation`.

  No ending is recorded as submitted: there is no confirmation recognizer yet.
- **Inert until a producer fills the list.** `buildGenericPackage` still files an empty
  `laterPageValues`, so in production every later page still stops for Paul. Filling the list
  (which keys, and Paul ticking each APPLY-012 key in To approve) is the next slice.

## Acceptance criteria
- [x] With no port bound, or an empty list, a later page hands off exactly as before.
- [x] A later page whose required fields all map from the list is filled with the approved values and pressed once, with a press recorded first; a third page works the same way.
- [x] A later page with an unmapped required field stops as `unmapped_required`, naming it, and presses nothing.
- [x] A later page that takes nothing from the list, page 1 shown again (also with a field more), or a later page shown again after its press, presses nothing.
- [x] A mapper answer with an unlisted key or value presses nothing.
- [x] A key is used at most once a page and at most `maxUses` in the run; a choice takes only an equal option.
- [x] The run stops at `MAX_GENERIC_PAGES` and when its time budget is spent, pressing nothing more.
- [x] The real driver reports a form after a press as a form and fills it (stand-in DOM), with NS-256's checks before the click.
- [x] `turbo run lint typecheck test` passes for gateways, pipeline, worker and their dependents.

## Failure modes
- The mapper throws: the run hands off as `driver_error`, nothing more pressed.
- A later page's form changes between read and press: the driver's NS-256 check throws (`driver_error`).
- The ATS times out: `ats` reports a timeout to the host's breaker, as on page 1.

## Observability
- The `apply.submit` span gains `northstar.apply.pages` (pages pressed). There are no new events.
- The diagnostic trace keeps fixed step codes. A later page's fill and submit reuse the `fill` and
  `submit` codes, within `MAX_TRACE_STEPS`.

## Out of scope
- Filling `laterPageValues` in the producer, and the Queue's ticks (next slice).
- The `form-map` route (item 3).
- Confirmation recognition, until Paul makes a real submission whose page we can record.
- Storing each page's field-list hash in the proof (item 6). Proof is kept only for a submitted
  application, which a general filler run can't yet be.

## Open questions
None.
