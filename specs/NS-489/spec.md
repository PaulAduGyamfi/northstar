# NS-489: Let Paul answer a required single checkbox for one application

Status: in progress
Parent: #794 (found by NS-487's cause on a Lever job, 2026-12-17: `unavailable:no_pick=1`)
Requirements: APPLY-004, ANS-001

## Why

A Lever form's last required question is a single checkbox: "Stay Connected", with the one box
"I understand that next steps will be sent via email and I have marked the sender addresses above
as safe." The general reader reads it as a `checkbox_group` with one option. Paul's own answer for
one application (`this_application`, NS-374 item 10) takes only text boxes and pick-one fields
(`select`, `radio_group`). So the application page listed the box as unavailable, nothing could
fill it, and the job stopped at prepare for good. Many forms end with a required acknowledgement
box like this one.

## Behavior

- A checkbox group with exactly one box takes Paul's own answer like a pick-one field
  (`takesOwnChoice` in `packages/domain`): the application page offers it with its one option, and
  his answer, when it is that option, ticks the box (option index 0).
- Nothing ticks it by itself. Code's own reading never maps it, and it is offered only on the
  application page's manual list, as pick-one fields are.
- The shared package check (`mapProblems`) and the Gate's own reading in `packages/db`
  (`resolves`) accept Paul's own answer on such a box, and still refuse it on any other checkbox
  group (`own_answer_kind`).
- A ticked box never counts as "profile only" (ADR-0050 item 1, `labelIsPauls`): only an own
  answer in a text box can, so the built-in rule never sends an acknowledgement without Paul's
  package tap.
- A group of several boxes ("select all that apply") is unchanged: still unavailable, never filled
  from one answer.
- The browser side is unchanged. `genericChoose` already ticks a box only when it isn't ticked, and
  checks the group's size against the approved page.

## Plan

1. `takesOwnChoice(field)` in `generic-package.ts`, used by the package check's own-answer rule.
   The Gate's `resolves` uses it too, and `labelIsPauls` counts an own answer as profile-only only
   in a text box.
2. `packages/pipeline/src/generic.ts` uses it where Paul's own answer is read (`resolve`), picked
   (`codePicks`) and offered (`genericDraftable`).
3. Tests (pipeline, domain, db): a one-box group is offered, maps to index 0 only with Paul's
   answer, builds a package, files at the Gate and is never profile-only. A two-box group stays
   unavailable, is never filled and is refused. Each acceptance test fails without its change.

## Out of scope

Several-box groups (they need an answer with several picks), and the other jobs' stops. The
extension's fill by label (`LABEL_FILL_KINDS`) still leaves out checkbox groups, so on a job handed
to the extension Paul ticks the box himself, which is safe.
