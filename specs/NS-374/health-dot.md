# NS-374: the health dot counts stuck items

Status: in progress (autonomous lane, ADR-0016)
Issue: #794 (NS-374), from the click-through of 2026-12-10. Every page's health dot said
"All working" while a stuck item waited under "Needs your attention". #945 fixed Status's
headline only, in the web app. The API's overall level, which the dot reads, still ignored stuck
items.
Requirements: RES-007, RES-013, OBS-002. Rules: ADR-0007.

## Behavior
- The API's `GET /system/health` folds stuck items into `overall` (`withStuck`,
  `apps/api/src/system.ts`). A `healthy` level becomes `degraded` while any open dead letter
  waits, so the dot reads "Needs a look", matching Status's "One item is stuck" (#945).
- A stuck list that can't be read is never "nothing stuck", as Status's headline says (#945). It
  also reads `degraded`, and is logged by the error's class only. The parts still answer.
- A worse level (`degraded`, `down`) stays as it is.
- The count comes from a new `stuckCount` port: `listOpenDeadLetters`' length, the same list
  `GET /dead-letters` and Status show.
- No migration.

## Tests
`apps/api/src/system.test.ts`:
- healthy parts with one stuck item read degraded;
- healthy parts with none stay healthy;
- an unreadable list reads degraded, still answers the parts, and logs no message text;
- `withStuck` keeps a worse level.

## Decisions made without Paul
- An unreadable stuck list counts as "needs a look", not "all working", the same as #945's
  headline.
