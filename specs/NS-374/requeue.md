# NS-374 robustness finding 4: an application whose details changed mid-round is never stuck

Status: done (autonomous lane, ADR-0016)
Issue: #794 (NS-374, "Robustness bar before add-ons"), finding 4 of the 2026-12-10 robustness pass
Requirements: RES-006 (safe to repeat), RES-007 (never a silent drop), APPLY-002
Rules that apply: ADR-0007, ADR-0016, AGENTS.md (status moves through `transitionApplication`)

## Why
A package round opens with `queued` → `package_ready`, files the package with the Gate, then moves
to `awaiting_approval`. A run that crashed in between resumes at `package_ready` with that round's
package id. When Paul's details changed since (contact, resume, answers), the rebuilt package has
another id, and `fileRound` stops with `inputs_changed` so a second package is never filed beside
the first. But `package_ready` could only move to `awaiting_approval` or `withdrawn`, so every
daily rerun stops the same way: the application is stuck for good, while its page says Northstar
"can try again on its next pass".

## Behavior
- The resumed round's package was never stored (so no Gate request exists for it): the application
  moves `package_ready` → `queued` by `system`, reason code `inputs_changed`, keyed
  `application:<id>:package:<old package id>:requeued`, and the same call opens a fresh round with
  the new inputs (a new package id, so a new Gate subject). Nothing is filed twice.
- The resumed round's package was stored (the crash came after filing): the application moves on
  to `awaiting_approval` under that round's own key, so its waiting request is the one Paul decides
  and the worker starts its submission run as for any filed round. No second request is filed.
- `transitionApplication` takes `package_ready` → `queued` only by `system` with reason code
  `inputs_changed`, and checks in the move's own transaction that the round has no stored package
  (`NotRequeueable` otherwise), so no caller can strand a filed request.
- A run still holding the round that was sent back (an attempt past its timeout, an older day's
  run) can never file it beside the fresh round: the Gate's package filings
  (`requestPackageApproval`, `requestGenericPackageApproval`) take the application's row lock
  first and refuse a round with a `:requeued` key (`refuseRequeuedRound`); the requeue's check takes
  the same lock, so a filing and a requeue of one round never both pass.
- `resumed` carries the stored round's own kind, so the worker starts a generic round as generic.
- `file_refused` is unchanged: a Gate refusal is the run's `pipeline.job` letter, and the daily
  rerun files again under the same round.

## Acceptance criteria
- [x] A round resumed with changed inputs and no stored package is requeued and a new round is
      filed in the same call; one Gate request, under the new package id (test).
- [x] A round resumed with changed inputs whose package was stored moves to `awaiting_approval`
      and files nothing new (test).
- [x] `transitionApplication` refuses `package_ready` → `queued` by `user`, without the reason
      code, or when the round's package is stored (tests).
- [x] A late filing of the round that was sent back is refused and the fresh round stays the one
      request (test, failing without the refusal).
- [x] The state machine allows `package_ready` → `queued` (test).

## Decisions made without Paul
- Paul (2026-12-10, relayed): "give all agents my yes to everything that needs my approval". The
  filed case moves forward instead of requeueing, so the Queue never holds an orphaned request.
- No migration: the state machine is enforced in code only.
- Three existing tests asserted the stuck behavior (`inputs_changed`, still at `package_ready`):
  `prepare.test.ts` and `prepare-generic.test.ts` now assert the new endings (`resumed` for a
  filed round; a requeue and a fresh filing for a never-filed one). Changing those assertions is a
  stop case, taken under Paul's yes above; the change is the fix the finding asks for.
- The feed reads the requeue as "Your details changed while Northstar worked: it will prepare the
  application again".
