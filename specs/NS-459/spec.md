# NS-459: Fill-only runs for every job-site type, then fix what stops each

Status: approved by Paul (2026-12-16: "I approve this whole task")
Requirements: APPLY-001…007, RES-006
Rules that apply: ADR-0002, ADR-0003, ADR-0034, ADR-0042; `.claude/rules/gateways.md`,
`.claude/rules/worker.md`, `.claude/rules/db.md`

## Why

Paul tested Northstar on real postings, and every application ended in "Needs you / Finish it
yourself". He wants each job-site type to apply on its own where it safely can, with fixes that
hold "for any job type that can encounter the behavior". To find the causes without sending
anything, he asked for a fill-only mode: the normal path up to the final press, then a table per
job saying where it stopped, why, and what the browser saw.

## Behavior (slice 1: fill-only)

**The gateway.** `fillOnlyApplication(ports, { candidateId, package })` in
`packages/gateways/src/apply/fill-only.ts` takes a stored package of either kind:

- It runs the same host and posting checks and file-hash checks as `submitApplication`, through
  helpers both paths now share (`deterministicTarget`, `approvedFiles`, `genericTarget`,
  `approvedGenericFiles`).
- It then runs the same `drive` / `driveGeneric` as a submission. The press it hands them is
  `fillOnlyPress`, which always throws `FillOnlyStop`. Every driver calls its `beforeClick` after
  every value is typed and read back, and before the click. The throw means the button is never
  pressed, and `drive` / `driveGeneric` answer `filled` with the steps and the filled page's
  screenshot.
- Its ports type is only `readFile`, `openDriver`, `openGenericDriver`, `onStep` and
  `resumeLayoutCurrent`. The compiler therefore stops it from verifying or spending an approval,
  claiming, recording a press, moving a status, opening a handoff or reporting to a breaker.
- A package with an `account` part (Workday sign-up or sign-in) or an `oracle` part (whose email
  step's Next sends a real code email) stops before anything opens (`account_step`,
  `oracle_email_step`). A by-hand site, a Greenhouse board or an Oracle site with no `oracle` part
  is refused by the same rule `submitGeneric` uses.
- No later page is ever reached, since page 1's press throws.
- A stop answers the same reason code a submission would (`form_changed`, `unmapped_required`,
  `driver_error`, a challenge). Its diagnostic holds the step trace, the screenshot and, for a
  `driver_error`, the cause: our own `DriverError` text (fixed words and locators), else the
  error's class. Never a Playwright message, which can quote typed values.
- The real submission paths can't reach `filled`: their press records a press and never throws
  `FillOnlyStop`. If they ever did, it is an `ApplyInvariantError`.

**The command.** `pnpm --filter @northstar/worker fill-only <job-url…>` runs
`bin.ts fill-only` (`apps/worker/src/fill-only.ts`). For each URL it follows the normal path:

1. Save the job (`ingestUrl`, the `jobs add` path), score it, and record it as Paul's own add.
2. Queue it (`queueJobForUser`), or take the job's existing application.
3. Run the worker's own pipeline activities: tailor, read the Greenhouse form, prepare. A job with
   no job-site source goes to the general filler's producer in the same checked browser.
   Rewording is off, so the resume is Paul's own lines. A page with no structure may still call
   job-extract, and a question code left new may call question-confirm, as `jobs add` and the
   pipeline do.
4. When a round is stored (`awaiting_approval`, the newest round's package through the new
   read-only `readRoundPackage`), run `fillOnlyApplication` on it with the worker's
   `browserPorts`.
5. Print one row per job: the URL's site type, the stage it stopped at (`save`, `queue`,
   `prepare`, `fill`, or `filled` when every field filled), the reason codes, and what the browser
   saw (the trace's steps and the driver's cause). Each filled page's screenshot goes to
   `private/fill-only/<run>/<n>.png` (gitignored), never a log.

**Safety interlock.** A filed package can be approved at filing by a rule, and a running worker
would then send it. Only a rule can approve without Paul, so the command refuses to start while
a saved application rule exists, and for the run it pauses the built-in "Your profile only" rule
(`agent:profile-send`), putting it back afterwards (in a `finally`; if that fails it says so and
exits 1). After each job, an application the run created is taken back out of the queue
(`removeFromQueue`, Paul's own removal: its waiting request closes), whatever happened, so the
worker never finishes or sends it later; a re-run puts it back first (`putBackInQueue`). That removal is Paul's own
(`removed_by_you`), so no rule ever sends that job later (NS-417): a job put back waits for his own
approval, which matches his plan to pick the jobs that get one real submit. A job
that already had an application keeps it untouched. If an application can't leave the queue the
rule stays paused and the command says so. Ctrl-C leaves the rule paused and says how to clean up,
and a run that finds the rule already paused leaves it paused and says so. It doesn't pause `auto_apply`: the general filler's read
before approval asks that switch, so pausing it would stop every career-site job at `prepare`,
and with no rule able to approve there is nothing for it to hold back.

## Acceptance criteria

- [ ] A gateway test on the fakes: fill-only fills a deterministic and a generic package, the
      drivers' submit count stays 0, and nothing is claimed, pressed, moved, verified or handed
      off.
- [ ] A gateway test: account and Oracle packages stop before any browser opens.
- [ ] A real-Chromium test (`browser/fill-only-real.test.ts`, the routed pages of
      `launch-real.test.ts`): every field fills, the screenshot is taken, and the form's action
      URL is never requested.
- [ ] A db test: `readRoundPackage` gives the newest round's package of either kind, hash-checked
      and the candidate's own, and nothing for another's.
- [ ] A worker test: the command refuses while a saved application rule exists, restores the built-in rule's
      switch, and renders a row per job without any field value.
- [ ] `/verify` passes in every touched package.

## Failure modes

- While the rule is paused, a running worker rewords resumes for other jobs it prepares (NS-422
  binds rewording whenever the rule is paused), and approval pushes for the filed packages reach
  Paul's phone until the run takes them out of the queue. Neither can send by itself.
- Filling sends what a page's own scripts read as it is typed, and an upload control (the
  Greenhouse embed) sends the resume file to the ATS at once. Nothing is submitted.

- A site that is slow or down: the same time limits as a submission; the row says `driver_error`
  with the timeout and no screenshot (a step may still be running).
- The model needed to read a career page is held back or unset: the row stops at `save`.
- The database or Temporal is down: the command fails at start, naming the class only.
- A crash mid-run: the built-in rule's switch stays paused (the safe direction) until Paul or the
  next run puts it back. The command says so at start when it finds it paused by an earlier run.

## Observability

The usual spans: `apply.fill_only` (the outcome code, never a value), the pipeline's own spans,
and the drivers' "Generic pre-click stop" log line (stage and detail codes). Saving, queueing,
tailoring and filing write their usual events. Fill-only itself writes no event: it acts on
nothing.

## Out of scope

- Real submissions. Paul picks those at the end.
- Pressing anything that acts on the employer's side: Oracle's email Next, account creation or
  sign-in, any "send code" or "verify".
- The fixes themselves. Each later slice fixes one cause by kind, with its own test.

## Open questions

- Typing into a page lets its own scripts see the values (autosave, analytics), and an upload
  control may send the file at once. Paul asked for every field to be filled, so this is accepted.
  The approval is the gate for sending, never for filling.
