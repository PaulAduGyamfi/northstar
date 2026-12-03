# NS-286: Make an approved round that never started visible, and write down the starter's one-hour window

Status: built
Requirements: RES-007 (dead letters), RES-006 (safe to repeat), APPLY-004
Rules that apply: ADR-0007 (fail small), ADR-0016, ADR-0017, `.claude/rules/db.md`,
`.claude/rules/worker.md`
Issue: #475 (parent #458)

## Why
The job pipeline's starter starts the submission run of each open round. Since NS-280 slice 3 an
approved round counts as open for one hour after its approval took effect
(`OPEN_ROUND_APPROVED_HOURS`). If the worker is down for that whole hour, a round Paul approved
that never had a submission run (an edited package, say) leaves the window and nothing ever says
so. That is a silent drop, which "fail small" forbids. The window also rests on an assumption,
written nowhere: Temporal keeps a closed run for at least an hour, so a repeated start inside the
window is refused.

## Behavior
1. **A record of starts.** Each time the starter starts a round's submission run, or finds it
   already started, it records that round once: append-only `submission_run_start` (candidate,
   application, package SHA-256; one row per round, the application the candidate's own). The same
   round again stores nothing.
2. **Rounds that never started.** On every pass, whether or not preparing applications is on, the
   starter reads approved rounds that left the window without a start:
   - the application is still `awaiting_approval`, and the round is its newest stored
     deterministic package;
   - its request isn't withdrawn, and it has a live approval (not undone) that took effect more
     than `OPEN_ROUND_APPROVED_HOURS` ago and less than 7 days ago, by the Gate's clock;
   - no `submission_run_start` row names it.

   Each becomes one dead letter: kind `pipeline.round` (new), subject `application:<id>`, reason
   `round_never_started`, key `pipeline.round:<applicationId>:<sha>`. So a round gets exactly one
   letter, however many passes see it. At most 50 a pass.
3. **Words.** "Needs your attention" names it ("Sending an application you approved") and says
   what happens next. Northstar never starts it by itself any more, so Try again says so and
   points to applying on the job's own page ("Prepare it again" is offered only for a turned-down
   package, so it isn't named).
4. **The window's assumption** is written into `.claude/rules/worker.md` and AGENTS.md: the
   window must stay shorter than the Temporal namespace's retention of closed runs (one hour against
   the dev server's default of about a day), so a repeated start inside it is refused.

## Acceptance criteria
- [ ] An approved round with no recorded start, past the window, yields exactly one letter, even
      over two passes.
- [ ] A round with a recorded start yields none.
- [ ] A round still inside the window, a pending one, a rejected, undone or withdrawn one, an
      older round of the same application, and an application that moved on yield none.
- [ ] The starter records a start for `started` and for `AlreadyStarted`, and a second record
      stores nothing.
- [ ] The missed-round check runs while preparing applications is off too.
- [ ] `pipeline.round` and `round_never_started` have words, and the plain-words tests pass.
- [ ] worker.md and AGENTS.md state the retention assumption.
- [ ] Checks pass in `packages/db`, `apps/worker` and `apps/web`.

## Failure modes
- A run exists with no record: one the job pipeline started itself (its start is now recorded
  too), one started before this shipped, or a start whose record failed. A run held back by a
  pause or its pacing leaves the application at `awaiting_approval` for as long as it waits.
  Before writing a letter the starter asks Temporal whether the round's run is known (running or
  closed within retention); if it is, it records the start and writes no letter, since the
  letter's words send Paul to apply by hand and that must never race a live run (security review).
  A run Temporal has forgotten has closed, so it can't submit any more.
- The missed-round read or a letter fails: the pass's existing failure path (retried, then the
  `pipeline.start` letter).
- Rounds approved in the week before this ships have no record. Those with a run Temporal still
  knows are recorded on the first pass; the rest never had a live run.
- Temporal can't be asked: the pass's failure path; no letter is written for that round.

## Observability
The letter's `dead_letter.recorded` event is its feed line. Start records write no event: they
are bookkeeping, and the run itself is visible.

## Out of scope
Starting a missed round by itself (that could resend an ended run once Temporal forgets it), a
setting tied to the namespace's retention, and the general filler's rounds.

## Open questions
None.
