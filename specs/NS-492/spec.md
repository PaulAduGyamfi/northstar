# NS-492: Show a repeated prepare stop again after the application moved

Parent: #794 (via NS-487 #1231). Requirements: APPLY-006, OBS-001, UX-020.

## Problem

The package step records its stop (`package.needs_human`) once per inputs basis: the same stop on
the same inputs writes nothing new. The progress reader (`readApplicationProgress`) drops a stop
once any `application.*` event follows it. So when the application moves and is prepared again
with nothing changed (Paul removes it and puts it back, or a fill-only run takes it out and puts
it back), the stop is met again, nothing is written, and the app shows **Filling in the form**
forever instead of **Needs you**. Its questions (such as a required consent box) are never
offered. The reader's comment named this as a known gap.

## Change

`recordPackageNeedsHuman` writes the same stop again when an `application.*` event came after the
stop it first wrote. The first stop keeps its key (`…:package_needs_human:<basis>`), so events
already stored still match. A repeat is keyed `…:<basis>:after:<newest application event id>`, so
it is written at most once per move, never once per pass.

## Acceptance

- The same stop after a status move is recorded once more, and not again without another move.
- The reader gives that stop's needs after the move.
- A stop whose reasons flip between two values with no move writes no more events than before.
- The move tests fail without the change.

## Out of scope

- Applications already stuck show their stop at their next prepare, not before (no backfill).
- Stop A, then B, then A with no move between still reads as B (unchanged): writing A again
  there would let a stop whose reasons flip write an event and a push on every pass
  (security review).
