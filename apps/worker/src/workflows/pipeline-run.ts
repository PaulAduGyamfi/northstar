import {
  type FormStep,
  type PackageStep,
  type PipelineResult,
  type PipelineStepName,
  type StartStep,
  stepFailedCode,
  type TailorStep,
} from "./pipeline-plan.js";

// The job pipeline's step order and endings as plain code (NS-280 slice 2), like `decide` for the
// submission: the workflow binds Temporal's activities and errors to it, and tests run it on
// fakes with no server.

// The run's letter when its answer-draft step failed or ran out of time (NS-281 slice 3c-2).
export const ANSWER_DRAFT_FAILED = "answer_draft_failed";

// Attempts per step before its dead letter (the workflow's retry policies use these).
export const PIPELINE_ATTEMPTS: Record<PipelineStepName, number> = {
  tailor: 3,
  // Held back by `source:greenhouse` (Paul's switch or the breaker) or Greenhouse failing for now:
  // retried for about an hour and a half (1, 2, 4, 8, 15, 15, 15 … minutes) before the letter.
  form: 10,
  prepare: 3,
  // The general filler's read and filing (NS-316 slice 8b): the apply host's breaker holds a read
  // back for up to 15 minutes, so retried for about an hour (1, 2, 4, 8, 15, 15 … minutes).
  generic: 7,
  start: 5,
};

export type PipelineSteps = {
  tailor: () => Promise<TailorStep>;
  form: () => Promise<FormStep>;
  prepare: () => Promise<PackageStep>;
  // NS-316 slice 8b: the general filler's producer for a job with no job-site source, on the
  // browser pool. Absent in runs started before it existed (the workflow's `patched`).
  generic?: () => Promise<PackageStep>;
  // NS-316 slice 8c: a filed general filler round starts its submission run here too. Absent in
  // runs started before it existed (the workflow's `patched`), which stop at generic_filed.
  startsGeneric?: boolean;
  start: (packageSha256: string) => Promise<StartStep>;
  // NS-281 slice 3c-2: drafts answers for the questions a stopped package left. Absent in runs
  // started before it existed (the workflow's `patched`). One attempt, never retried; its failure
  // records a letter and never fails the run, whose needs-you line already stands.
  draft?: () => Promise<unknown>;
  // NS-390 slice 3: when the draft step stored a cover letter (its result's `letter` is
  // "drafted"), prepare the package once more, so it files the same day. Absent in runs started
  // before it existed (the workflow's `patched`).
  reprepare?: boolean;
  // #816: when that once-more preparation hands a general filler job over again (its letter is
  // the package's now), run the general filler's producer on the browser pool, as the first time.
  // Absent in runs started before it existed (the workflow's `patched`), which stop as they did.
  genericReprepare?: boolean;
  // The run's one dead letter.
  letter: (reasonCode: string, attempts: number) => Promise<unknown>;
  // How a step's thrown error reads: the workflow was cancelled (no letter), the step's retries ran
  // out, or it failed for good at once (a non-retryable error).
  failureOf: (error: unknown) => "cancelled" | "exhausted" | "failed";
  // Fails the run visibly after a refusal's letter (the workflow throws a non-retryable failure).
  stop: (reasonCode: string) => never;
};

// Whether the draft step stored a cover letter (its result's `letter`), read defensively: a result
// recorded before NS-390 slice 3 has none.
function letterDrafted(result: unknown): boolean {
  return (
    typeof result === "object" &&
    result !== null &&
    (result as { letter?: unknown }).letter === "drafted"
  );
}

export async function runPipeline(steps: PipelineSteps): Promise<PipelineResult> {
  // A step whose activity failed for good: a dead letter makes it visible, then the error is
  // rethrown so Temporal shows the failure too. A cancellation records nothing.
  async function step<T>(name: PipelineStepName, call: () => Promise<T>): Promise<T> {
    try {
      return await call();
    } catch (error) {
      const failure = steps.failureOf(error);
      if (failure === "cancelled") throw error;
      await steps.letter(
        stepFailedCode(name),
        failure === "exhausted" ? PIPELINE_ATTEMPTS[name] : 1,
      );
      throw error;
    }
  }

  // A refused tailor or an unreadable form doesn't stop the run: the package step then says what's
  // missing (no resume file, no form) as the visible needs-you line.
  await step("tailor", steps.tailor);
  await step("form", steps.form);
  let prepared = await step("prepare", steps.prepare);
  if (prepared.kind === "generic") {
    // A run started before the general filler existed leaves it for a later day's run.
    if (!steps.generic) return { kind: "skipped", reason: "not_queued" };
    prepared = await step("generic", steps.generic);
    // Only one hand-off: the producer never answers "generic" again.
    if (prepared.kind === "generic") {
      await steps.letter("generic_loop", 1);
      return steps.stop("generic_loop");
    }
  }
  // Waits in To approve. Since slice 8c its submission run starts below like any round's, which
  // waits for Paul's decision; a run from before then, or a result recorded with no hash, leaves
  // the start to the starter's next pass.
  if (prepared.kind === "generic_filed") {
    if (!steps.startsGeneric || prepared.packageSha256 === undefined) {
      return { kind: "generic_filed" };
    }
    prepared = { kind: "filed", packageSha256: prepared.packageSha256 };
  }
  // Already visible: Paul's needs-you line, or nothing to do for this application.
  if (prepared.kind === "needs_human") {
    let drafted: unknown = null;
    if (steps.draft) {
      try {
        drafted = await steps.draft();
      } catch (error) {
        if (steps.failureOf(error) === "cancelled") throw error;
        await steps.letter(ANSWER_DRAFT_FAILED, 1);
      }
    }
    if (!steps.reprepare || !letterDrafted(drafted)) return { kind: "needs_human" };
    // The cover letter just stored is the package's now: prepare it once more (never a second
    // draft: a package that still stops waits for Paul, its needs-you line updated).
    prepared = await step("prepare", steps.prepare);
    if (prepared.kind === "generic" && steps.generic && steps.genericReprepare) {
      prepared = await step("generic", steps.generic);
      // Only one hand-off, as the first time.
      if (prepared.kind === "generic") {
        await steps.letter("generic_loop", 1);
        return steps.stop("generic_loop");
      }
      if (prepared.kind === "generic_filed") {
        if (!steps.startsGeneric || prepared.packageSha256 === undefined) {
          return { kind: "generic_filed" };
        }
        prepared = { kind: "filed", packageSha256: prepared.packageSha256 };
      }
    }
    if (prepared.kind !== "filed" && prepared.kind !== "skipped" && prepared.kind !== "stopped") {
      return { kind: "needs_human" };
    }
  }
  if (prepared.kind === "skipped") return prepared;
  if (prepared.kind === "stopped") {
    await steps.letter(prepared.reasonCode, 1);
    return steps.stop(prepared.reasonCode);
  }
  const { packageSha256 } = prepared;
  const started = await step("start", () => steps.start(packageSha256));
  return {
    kind: started.kind === "started" ? "submission_started" : "submission_exists",
    packageSha256,
  };
}
