# NS-374 R10: a tailored resume that fails its own check is never saved

Status: in progress (autonomous lane, ADR-0016)
Issue: #794 (NS-374, "Robustness bar before add-ons"), R10 of the 2026-12-10 re-audit
Requirements: TLR-002 (every line cites an atom), APPLY-001
Rules that apply: ADR-0004 (no fabrication), ADR-0007 (fail small), ADR-0016

## Why
`tailorForJob` ran `validateTailoredResume` and then saved the version and its PDF whatever the
result, so a page with a line no atom backs (a number or name its atoms don't hold, an unknown
atom, a lost role) became the job's newest tailored resume. The package step takes the newest
stored PDF, so the job pipeline could file a package whose resume failed its own provenance check.
Only `profile tailor` printed the failure.

## Behavior
- A page that fails `validateTailoredResume` returns `{ kind: "invalid", failures }`: nothing is
  scored or saved (no `tailored_resume` row, no `stored_file`, no `resume.tailored` event).
- The worker's tailor port answers it as `refused` with reason `invalid_resume`, as for any other
  refused tailor. The pipeline goes on, and the package step stops visibly with `no_resume_file`
  (`package.needs_human`) when the job has no stored version.
- `profile tailor` prints each failure (item and problem, never a line's text beyond what the
  check names) and "Not saved: …", and exits 1.

## Not in this slice
- A version saved before this change while failing its check is still the job's newest version
  and is still read by the package step. Stored versions keep their `validation`; making the
  readers skip a failed one is a follow-up: #934 (NS-403), which also makes a refused tailoring visible when an older version is used.
- A job whose older version passed keeps using that older version when a newer page fails.

## Tests
- `run.test.ts`: a master whose atom quote holds a digit from another script makes the page fail;
  the run is `invalid` with failures and saves nothing (fails without the change: `tailored`, saved).
- `tailor-cli.test.ts`: an `invalid` run prints each problem and "Not saved", exit 1.
