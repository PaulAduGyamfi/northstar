# NS-187: The job pipeline's tailor step rewords with the model

Issue: #149 (Parent: #83), step 4. Requirements: TLR-001, TLR-002. ADRs: ADR-0004 (no
fabrication), ADR-0013, ADR-0016 item 8, ADR-0021 (spend cap), ADR-0035 (feature settings).

## Problem

The `resume-tailor` route has had real recordings and a baseline since NS-268. But nothing calls
`tailorWithModel` with `enabled: true`. Every resume the job pipeline sends is the deterministic
one, the master's lines verbatim. Step 4 of #149 asks whether a caller may turn the route on.

## Decision

This slice builds the rewording and its checks, but does not turn it on in the job pipeline. Both
reviews found reasons to wait for Paul:

- **Every day, a stuck application would be reworded again.** The starter reruns each queued
  application once a UTC day. The deterministic tailor stores nothing new for the same content,
  but the model's text differs on each call. So each day would bring a new model call, a new
  tailored version and PDF, and (since the PDF's hash is part of the package step's basis) a new
  "needs you" line. Fixing that means keeping the deterministic base's hash with each version,
  which is the next slice.
- **It changes what goes out under Paul's name.** "Turn them all on by default" (#842) was about
  the feature switches. Turning on a model that rewords his resume is his own call to make on
  #149.

## What this slice builds (no migration)

1. `packages/profile`: `unbackedWords` (`model-tailor.ts`). Every letters-only word of a
   model-written line comes from its cited atoms (their line, what and how), their roles or the
   skills, or is one of a fixed list of small connecting words. Job text reaches the model, and a
   lowercase claim ("holds a security clearance", "willing to relocate") names nothing the earlier
   checks see. `tailorWithModel` and the eval's grader run it after `checkModelResume`. Paul's real
   recordings still pass 5/5 under it. Words joined with a hyphen or apostrophe are checked part
   by part.
2. `tailorForJob` takes an optional `reword` port: the model's rewording at the fitted page's line
   budget.
   - It is used only when the port is there and Paul passed no toggles.
   - The reworded resume replaces the fitted one only when all of these hold:
     - `tailorWithModel` itself used it;
     - its sections and lines are exactly the fitted page's;
     - an approved thesis stays the summary;
     - `validateTailoredResume` and `unbackedWords` pass again;
     - its PDF takes no more pages than the fitted one.
   - Anything else keeps the deterministic resume, including a call that throws or takes longer
     than `REWORD_TIMEOUT_MS` (60 s, well inside the worker's 2-minute tailor step).
   - The run answers `reword` as a code.
3. `apps/worker`: `tailorRewordPort` builds that port: `tailorWithModel`, turned on, through one
   gateway per candidate behind the `agent:resume-tailor` switch, the `anthropic` breaker and the
   spend cap. `pipelinePorts` doesn't bind it, so nothing changes in the pipeline until Paul turns
   it on.

## Remaining (for Paul, on #149)

- Turn it on, or not.
- Before it is turned on:
  - keep the deterministic base's hash with each tailored version and skip the model when it is
    unchanged;
  - add a daily count of calls;
  - offer `agent:resume-tailor` on Status from the start;
  - put whether the model reworded the resume in the feed.

## Rules that apply

- Code decides, the model drafts: plain code checks every reworded line. A failing resume never
  goes out; the deterministic one does.
- The independent-work section and the contact block are never sent to the model
  (`resumeTailorInput`).
- The job's text reaches the model only inside the route's untrusted block (unchanged).

## Done when

`unbackedWords` refuses a planted lowercase claim and passes Paul's recordings. `tailorForJob`
keeps a reworded resume only when every check holds, and otherwise keeps the deterministic one.
Tests cover used, invalid (a planted claim included), shape, failed, timed out, a passed-on reason,
toggles, the thesis, and the paused switch in the worker's own wiring. The pipeline is unchanged,
and `checks` is green.

## Slice 2: turned on (no migration)

Paul's words of 2026-12-10, relayed by the orchestrator and posted on #149: "No more waiting for
me I approve all bash commands and anything that needs approval" and "Turn them all on by
default". The security review found that a saved "Send applications for me" rule could send a
reworded resume Paul never saw, so the orchestrator chose: never reword while any application
auto-approve rule is saved.

1. **Reruns reuse the rewording.** A reworded version's stored resume carries `rewordedFrom`, the
   SHA-256 (sorted keys) of the deterministic page it came from. `tailorForJob` reads the newest
   stored version (`readLatest`). When it carries today's page's hash, its lines are checked again
   (the same checks as a fresh rewording: shape, thesis, `validateTailoredResume`, `unbackedWords`,
   page count). If they pass, it is reused with no model call (`reused`). The save then holds the
   same content, so it stores nothing new: no new PDF and no new needs-you line. A changed page,
   a stored version that fails its checks, or no stamp asks the model again.
2. **A daily count.** `tailorRewordPort` counts the route's calls today (`countRouteCallsToday`)
   and makes none at `MAX_TAILOR_REWORDS_PER_DAY` (20), answering `capped`. Runs at the same time
   can go a few over, as with answer drafts.
3. **The switch on Status.** `agent:resume-tailor` is one of the switches Status always offers, so
   Paul can pause it before it ever runs. Paused, the tailor step binds neither the model nor a
   stored rewording, so Claude's wording stops going out, not only new calls (as with no key).
   Each save's span carries the outcome as `northstar.tailor.reword` (a code), so a capped day or
   a run of failed checks shows in traces.
4. **The feed line.** A reworded save carries `reworded: true` in `resume.tailored`, and its line
   ends ", reworded by Claude and checked".
5. **On, only without an application rule.** `pipelinePorts` binds the port whenever the worker
   has a Claude key (`config.draftingLlm`) and no `application_package` auto-approve rule is saved
   (`readApprovalPolicies`, read at each tailor step). With one, neither the model nor a stored
   rewording is used: the deterministic resume goes out, so every reworded resume is one Paul
   approves himself. A rule for another kind (prep plans, follow-ups) doesn't stop it.
6. **A reused rewording gets every check a fresh one does**, `checkModelResume` included (the
   security review): the same skills, notes and lines as the fitted page, no number or name the
   cited atoms lack.

Done when: a rerun of the same page makes no call and stores nothing, and the cap makes no call.
The Status page offers the switch, the feed line says so, and `checks` is green.

