# NS-374 (#794): a rule never sends a reworded resume

Found by the "sends once, approves once" audit of 2026-12-10.

## Problem

NS-187 slice 2 keeps every reworded resume in front of Paul by not rewording while an application
auto-approve rule is saved. That check runs only in the worker's tailor step
(`apps/worker/src/wiring.ts`). The package names the job's newest tailored PDF
(`readPackageInputs`), and neither `derivePackage` nor `evaluatePackage` knows whether that version
was reworded. A version reworded before Paul saved the rule can still go out under it:

1. With no rule saved, the tailor step stores a reworded version.
2. The form read retries for about 90 minutes (a 5xx or a held-back call), and Paul saves "Send
   applications for me" meanwhile.
3. `preparePackage` files the round with that PDF, and the rule approves it.

The same holds for a crash resume at `package_ready` (no tailoring) and an `inputs_changed`
requeue, which files a fresh round in the same call.

## Change

The Gate decides it from storage, inside its filing transaction:

- `requestApprovalWithFacts` takes the package's resume SHA-256 as well as its application.
- `resumeIsReworded` (`packages/db`, `reworded-resume-read.ts`, read-only) asks whether any
  tailored version of the application's own job naming that PDF carries `rewordedFrom`, the stamp
  `tailor/run.ts` puts on a reworded version.
- If so, a rule's approval becomes `{ auto: false, why: "reworded_resume" }` (a new
  `PolicyOutcome` reason, checked after `declined_before` and `offered_by_hand`). The round waits in
  To approve like any other.

No migration, no new table, no producer change. Generic packages pass their resume too, though no
rule approves one today.

The "Send applications for me" preview (`previewPolicy`) counts the rule's conditions only, as it
already does for `declined_before` and `offered_by_hand`: a round held for a reworded resume still
counts there.

## Tests

`reworded-resume-read.test.ts`:
- a reworded version's round waits for Paul;
- the plain version's round is still rule-approved;
- the reader counts only the application's own job, the named PDF and the candidate's own rows.

## Out of scope

The audit's [M] items: answers batch-approved unread, liveness withdraw failures with no letter,
Oracle sign-in stops at the form stage, the per-attempt start limit, "I applied" after a refiled
round, a drafted and a typed `this_application` answer racing, and NS-403.
