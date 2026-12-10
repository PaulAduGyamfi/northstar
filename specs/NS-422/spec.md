# NS-422: the profile rule isn't undone by rewording, and an approved answer wakes every waiting application

Issue #1008 (Parent: #794), from Paul's audit of 2026-12-10: "As they come let's fix based on your
recommendation on what was found."

## What

1. **Rewording is opt-in (P0).** The worker's tailor binds Claude's rewording only while no
   application rule is saved **and** the built-in "Your profile only" rule is paused
   (`agent:profile-send` off). The Gate never lets that rule send a reworded resume
   (`reworded_resume`), so before this up to 20 of 25 packages a day went back to To approve.
2. **The card says why (P2).** A waiting package that sends a reworded resume carries the need
   `reworded_resume` ("Claude reworded your resume", medium risk, "Words Northstar wrote").
3. **An approved answer wakes every stopped application (P1).** `readPipelineWork`'s `answer`
   wake key also takes an effective, live approval of a shared answer drafted for another
   application (any kind but `this_application`), for an application whose newest stop waits on a banked answer (`no_bank_answer`); a stop for
   anything else isn't woken. Each approval names one new run per such application, at most 10
   new runs a pass.
   Drafting files a question once while it is open, so the others would wait for the next day.

## Rules that apply

- The Gate is unchanged: `reworded_resume` still holds every rule back (ADR-0050, #794).
- No migration. No new setting: pausing the profile rule (Status, or "Send applications for me")
  is the one way to turn rewording on.
- `.claude/rules/worker.md`: a new start names a new run id only through `readPipelineWork`.

## Plan and tasks

- [x] `apps/worker/src/wiring.ts`: the profile switch in the rewording condition; tests in
  `tailor-reword.test.ts`, and a hands-off e2e case with a reword port bound (it fails without the
  fix: the port is asked once).
- [x] `packages/db`: `rewordedPackageRequests` (read-only, both package tables), and the wider
  `answer` wake key; PGlite tests.
- [x] `apps/api`: the `rewordedResumes` port and the `reworded_resume` need; a failed read only
  leaves the reason out.
- [x] `apps/web`: the need's words, risk and group.
- [x] AGENTS.md.
