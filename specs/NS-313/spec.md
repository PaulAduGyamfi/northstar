# NS-313: pnpm beta:check lists only the safety switches whose feature is built

Status: in review
Requirements: UX-013; issue #547, parent #493
Rules that apply: `.claude/rules/web.md` (plain words), AGENTS.md (`pnpm beta:check`)

## Why
Since NS-312 the Status page leaves out switches for features Northstar doesn't have
(`outreach_send`, `inbox_auto_label`, `gmail_labels`). It shows one only while it is still paused,
so it can be resumed once. `pnpm beta:check` still listed "Sending emails" and "Labelling your
inbox" among the safety switches, so the two disagreed, and a first-time user was told to check
switches that do nothing.

## Behavior
- One list, `NOT_BUILT_SWITCHES`, and one rule, `showsSwitch(subsystem, on)`, in
  `packages/domain` (`unbuilt-switches.ts`): a switch shows when its feature is built, or while it
  is still paused.
- The worker's `switchList` (`apps/worker/src/check/facts.ts`) always shows `auto_apply` and
  `push`, then one switch per watched kind of board, then any other switch `showsSwitch` allows.
- The web app keeps its copy (`NOT_BUILT` in `apps/web/src/system.ts`, which doesn't depend on
  `packages/domain`). `unbuilt-switches-parity.test.ts` fails when the two lists differ.

## Acceptance criteria
- [x] `beta:check` leaves out an unbuilt switch that is on, and shows one still paused (`check.test.ts`).
- [x] `showsSwitch` tests in `packages/domain`.
- [x] The web and domain lists can't drift (parity test).
- [x] No assertion loosened: two rows change one-for-one because the fixed list changed.

## Failure modes
None new: the check reads what it read before and shows less.

## Observability
None: no new action or call.

## Out of scope
- The Status page's own rule (NS-312).
- Any database change: the switches stay storable.

## Open questions
None.
