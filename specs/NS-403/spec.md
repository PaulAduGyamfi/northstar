# NS-403: Never send a stored tailored resume that failed its check, and stop visibly when tailoring is refused

Parent: #794 (NS-374 R10, `specs/NS-374/tailor-refuse.md`). Issue #934.

## Why

Since R10 the tailor never saves a page that fails `validateTailoredResume`. Two gaps remain:

1. A version saved before R10 with `validation.ok = false` can still be a job's newest version, and
   `readPackageInputs` (used by the package step and the Gate's package check) takes its PDF.
2. When today's tailoring is refused, the package step quietly uses an older stored version, which
   may come from an earlier resume import. No line in the feed or the application says so
   (ADR-0007 "fail small"; "if it isn't in the feed, it didn't happen").

## Behavior

- **Usable version.** A job's usable tailored resume is its newest version that:
  - is from the current resume import (`kind = 'resume'`, not superseded);
  - has a stored `validation.ok` of true;
  - has a PDF.

  A page checked against an earlier import cites atoms that aren't in the current master, so this
  is the database's form of "passes `validateTailoredResume` against the current master". No
  packages/profile code runs in the database. `readPackageInputs`, and through it the package step
  and the Gate (`requestPackageApproval`, `requestGenericPackageApproval`), read only this
  version. So does Paul's "Download your resume for this job" on a by-hand application.
- **Refusal recorded.** When `tailorForJob` refuses a page (`invalid`), its optional `refused` port
  records one `resume.tailor_refused` event on `job:<id>`. The event is by `system` and carries:
  - payload: the job id, the import id, the newest version at the time (`afterVersion`, 0 with
    none) and the failure count;
  - reason: a fixed-word feed line, "The tailored resume failed its own check, so it wasn't
    saved: N problems".

  It is keyed by the job, `afterVersion` and the SHA-256 of the refused page, so a daily rerun of
  the same page records it once. The failures and the page are never stored: they quote resume
  lines. The worker binds the port. `profile tailor` doesn't: Paul's own run (with `--drop` toggles, say) is a trial, and its refusal is printed to him.
- **Refusal wins over older versions.** When the job's newest refusal has `afterVersion` at least
  the usable version's number, no version is usable and `readPackageInputs` says `resumeRefused`.
  The package step (Greenhouse, generic and Oracle producers) then stops with `invalid_resume`
  instead of `no_resume_file`.
  - `invalid_resume` is a `package.needs_human` code, shown on the application page.
  - The fix link points to "Your resume".
  - A later version that passes (after Paul fixes his resume) has a higher number, so it is used
    again.

- **Same page after a refusal.** Saving a passing page identical to the newest version normally
  stores nothing. When a refusal came after that version, it is stored again as a newer version,
  so the refusal is cleared (`saveTailoredResume`).
- **A crashed round already filed.** At `package_ready` with its package stored and no usable resume
  now, the round moves on to `awaiting_approval` (`resumeFiledRound`) instead of stopping there for
  good. The pipeline never tailors past `queued`, so nothing else would clear that stop.

## Not in this slice
- An approval given before this change still sends the PDF its package names. Paul saw that
  resume when he approved it, and the Gate checks the package's file hash at send time.
- A waiting package whose resume is no longer usable can't be edited or ticked. The Gate refuses
  with `package.resume`, as it already did when a newer version was saved. Paul turns it down and
  presses "Prepare it again".

- Accepted audit line edits change the master without a new import. A stored version from before
  such an edit is still used. This is unchanged.
- No migration. `validation` and `profile_source_id` are already stored, and the refusal is an
  event.

## Tests

- A stored version whose validation failed, or from an older import, is not a package's resume.
- After a refusal, `readPackageInputs` gives no resume and `resumeRefused`. A newer passing
  version clears it.
- The same refusal recorded twice stores one event.
- `tailorForJob` calls `refused` with the counts only.
- `preparePackage` stops with `invalid_resume` on a refused resume.
- The worker's tailor step records the refusal.
