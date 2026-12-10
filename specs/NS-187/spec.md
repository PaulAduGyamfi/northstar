# NS-187: The job pipeline's tailor step rewords with the model

Issue: #149 (Parent: #83), step 4. Requirements: TLR-001, TLR-002. ADRs: ADR-0004 (no
fabrication), ADR-0013, ADR-0016 item 8, ADR-0021 (spend cap), ADR-0035 (feature settings).

## Problem

The `resume-tailor` route has had real recordings and a baseline since NS-268. But nothing calls
`tailorWithModel` with `enabled: true`. Every resume the job pipeline sends is the deterministic
one, the master's lines verbatim. Step 4 of #149 asks whether a caller may turn the route on.

## Decision

Paul, relayed by the orchestrator on 2026-12-10: "Turn them all on by default", and "No more
waiting for me I approve all bash commands and anything that needs approval". The orchestrator
chose option (a) for the control: no new feature setting, so no migration. The route sits behind
the `agent:resume-tailor` switch, the `anthropic` breaker and the spend cap, and is on by default.
Paul pauses it on Status, which now offers that switch from the start.

## What to build (no migration)

1. `packages/profile` `tailorForJob` takes an optional `reword` port: the model's rewording at the
   fitted page's line budget.
   - It is used only when the port is there and Paul passed no toggles.
   - The reworded resume replaces the fitted one only when all of these hold:
     - `tailorWithModel` itself used it, so `checkModelResume` passed;
     - its sections and lines are exactly the fitted page's;
     - an approved thesis stays the summary;
     - `validateTailoredResume` passes again;
     - its PDF takes no more pages than the fitted one.
   - Anything else keeps the deterministic resume, including a call that throws (held back, no
     answer). The tailoring never fails for it.
   - The run answers `reword`: `used`, `not_asked`, `toggles`, `tailorWithModel`'s reason,
     `shape`, `too_long`, `invalid` or `failed`.
2. `apps/worker` `pipelinePorts` binds `reword` to `tailorRewordPort` whenever a Claude key is set
   (`config.draftingLlm`). That port is `tailorWithModel`, turned on, through one gateway per
   candidate behind the stored switch, breaker and spend cap. The outcome goes on the activity's
   span as `northstar.tailor.reword`, a code only.
3. Web: Status's always-offered switches gain `agent:resume-tailor` ("Tailoring your resume"),
   so Paul can pause it before it ever runs.

`profile tailor` (Paul's command) is unchanged: it stays deterministic.

## Rules that apply

- Code decides, the model drafts: plain code checks every reworded line. A failing resume never
  goes out; the deterministic one does.
- The independent-work section and the contact block are never sent to the model
  (`resumeTailorInput`).
- The job's text reaches the model only inside the route's untrusted block (unchanged).

## Done when

A queued job's resume is reworded by the model when every check holds, and is otherwise the
deterministic one. Tests cover used, invalid, shape, failed, a passed-on reason, toggles, the
thesis, and the paused switch in the worker's own wiring. `checks` is green.
