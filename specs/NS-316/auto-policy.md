# NS-316: How "submit by itself for strong matches" works today, and what's missing

Paul chose auto-approve policies for hands-free submitting (APPLY-004, ADR-0002). This is how
that works in the code on `main`, as of 2026-12-02, and what stops it from ever firing in
practice.

## How it works
1. The worker's job pipeline (`WORKER_JOB_PIPELINE=on`, off by default) does three things:
   - queues ready jobs in the `queue` band;
   - tailors the resume and reads the Greenhouse form;
   - builds the package (`preparePackage`).
2. `filePackage` files it through `requestPackageApproval`. The Gate derives the package's facts
   from stored records itself (`derivePackage`, `packages/db`): the fit score, `adapter: "known"`,
   `formSeenBefore`, and each answer's source and word count.
3. `evaluatePolicies` (`packages/domain/src/approval.ts`) approves at filing when one stored rule
   holds. A rule holds when the package meets all of these:
   - its fit is at least `minFit`;
   - its adapter is `known`;
   - its form was seen before;
   - every answer is `bank_exact`, or `bank_high_confidence` if the rule allows that;
   - no free-text answer is longer than `maxFreeTextWords`.

   Otherwise the package waits in the Queue. The Gate never lets a policy approve an application
   Paul rejected, undid or withdrew before (`declined_before`).
4. Like any approval, a policy's approval takes effect after the 2-minute undo window. The relay
   then signals the submission run, and the Apply Gateway submits behind `auto_apply`,
   `adapter:<ats>` and the ATS breaker, at the pacing limits.

## What's missing, in order of impact
1. **Paul can't set a policy.** `setApprovalPolicies` has no caller: no API endpoint, no page and
   no CLI command. With no rules stored, every package waits (`no_policies`).
   - Fix: a "Send by itself" settings page with the API's `GET` and `POST /settings/policies`,
     session only, checked by `parsePolicySet`.
   - No ADR needed: APPLY-004 and ADR-0002 already allow it.
2. **"Form seen before" is almost never true.** `readPackageInputs.seenBefore` needs another job's
   application, sent by the Apply Gateway, whose stored form has the same SHA-256. That hash covers
   the job's whole question list, including the question ids, which Greenhouse numbers per posting.
   Two postings, even at one company, almost never share it. So the APPLY-003 floor ("no autonomous
   submit on unseen form shapes") blocks every first application to every job.
   - Fix: define the shape from what Paul approved rather than from ids. For example, every
     required question's normalized label, kind and choices, each sent before through the Gateway.
   - Needs an ADR: it reinterprets APPLY-003's floor.
3. **Factual answers count as "new".** `bankSource` marks every answer from a setting as `new`
   (NS-141: marked for review). Almost every form asks work authorization or sponsorship, so
   `answers_reused` fails on nearly every package.
   - Fix: a rule flag such as `allowSettingAnswers`. A settings answer would then count as reuse
     when the canonical factual question matched by code (never a model's pick) and the choice is
     an exact option.
   - Needs an ADR amendment to APPLY-004's wording, and the Gate's own check in
     `package-approval.ts`.
4. **A required cover letter is always `new`.** Any posting that requires one waits. That's
   probably right until cover letters are drafted and banked.
5. **Nothing submits on Greenhouse yet.** The driver refused Greenhouse's current board (id-only
   fields, comboboxes). NS-316 slice 2 fixes that. A visible reCAPTCHA on real boards would still
   make each one a handoff (ADR-0028's open question).
6. **Only Greenhouse forms are read.** Lever's and Ashby's APIs publish no questions, so their
   packages stop at `no_form`. The general filler (ADR-0034, Proposed) would read them from the
   page, but it keeps APPLY-003's floor: generic forms always wait for Paul.
7. **Everything is off by default:**
   - `WORKER_JOB_PIPELINE`;
   - `WORKER_APPLY_BROWSER`, with `WORKER_CHROMIUM_PATH`;
   - the `auto_apply` switch;
   - `adapter:greenhouse`.

   That's on purpose (the runbook turns them on one at a time), but Paul has to do it.

## Smallest path to the first hands-free submission
1. NS-316 slice 2: the driver fills Greenhouse's current board.
2. A policies page (gap 1). No ADR is needed.
3. An ADR and code for gaps 2 and 3, decided by Paul, since both loosen a floor he set.
4. Paul turns on the worker settings and switches, per `docs/runbooks/beta.md`.

Until gaps 2 and 3 are decided, the honest promise is "one tap": the package is ready, Paul
approves it in the Queue, and it submits itself (APPLY-005).
