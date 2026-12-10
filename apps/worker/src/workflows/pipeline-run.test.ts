import { describe, expect, it } from "vitest";
import type { PackageStep } from "./pipeline-plan.js";
import {
  ANSWER_DRAFT_FAILED,
  PIPELINE_ATTEMPTS,
  type PipelineSteps,
  runPipeline,
} from "./pipeline-run.js";

// The job pipeline's step order and endings (NS-280 slice 2) on fakes: which endings record a
// dead letter, with how many attempts, and which fail the run.

const SHA = "d".repeat(64);

class Cancelled extends Error {}
class Exhausted extends Error {}
class Stopped extends Error {}

function fakeSteps(options: {
  prepared?: PackageStep;
  failing?: "tailor" | "form" | "prepare" | "start";
  error?: Error;
  started?: "started" | "exists";
}) {
  const ran: string[] = [];
  const letters: [string, number][] = [];
  const fail = (name: string) => {
    ran.push(name);
    if (options.failing === name) throw options.error ?? new Error("down");
  };
  const steps: PipelineSteps = {
    tailor: async () => {
      fail("tailor");
      return { kind: "tailored", saved: true };
    },
    form: async () => {
      fail("form");
      return { kind: "stored" };
    },
    prepare: async () => {
      fail("prepare");
      return options.prepared ?? { kind: "filed", packageSha256: SHA };
    },
    start: async (sha) => {
      fail(`start:${sha === SHA}`);
      if (options.failing === "start") throw options.error ?? new Error("down");
      return { kind: options.started ?? "started" };
    },
    letter: async (reasonCode, attempts) => {
      letters.push([reasonCode, attempts]);
    },
    failureOf: (error) =>
      error instanceof Cancelled
        ? "cancelled"
        : error instanceof Exhausted
          ? "exhausted"
          : "failed",
    stop: (reasonCode) => {
      throw new Stopped(reasonCode);
    },
  };
  return { steps, ran, letters };
}

async function outcome(run: Promise<unknown>): Promise<unknown> {
  try {
    return await run;
  } catch (error) {
    return [(error as Error).constructor.name, (error as Error).message];
  }
}

describe("runPipeline (NS-280 slice 2)", () => {
  it("runs the steps in order and starts the filed round's submission, recording no letter", async () => {
    const f = fakeSteps({});
    expect([await runPipeline(f.steps), f.ran, f.letters]).toEqual([
      { kind: "submission_started", packageSha256: SHA },
      ["tailor", "form", "prepare", "start:true"],
      [],
    ]);
  });

  it("reads a submission an earlier run started as already there", async () => {
    const f = fakeSteps({ started: "exists" });
    expect(await runPipeline(f.steps)).toEqual({ kind: "submission_exists", packageSha256: SHA });
  });

  it("ends at Paul's needs-you line or a skip without a letter or a submission", async () => {
    const needed = fakeSteps({ prepared: { kind: "needs_human" } });
    const skipped = fakeSteps({ prepared: { kind: "skipped", reason: "not_queued" } });
    expect([
      await runPipeline(needed.steps),
      await runPipeline(skipped.steps),
      needed.ran.includes("start:true") || skipped.ran.includes("start:true"),
      [...needed.letters, ...skipped.letters],
    ]).toEqual([{ kind: "needs_human" }, { kind: "skipped", reason: "not_queued" }, false, []]);
  });

  it("records a refusal's letter and then fails the run, starting nothing", async () => {
    const f = fakeSteps({
      prepared: { kind: "stopped", reasonCode: "file_refused_invalid_request" },
    });
    expect([await outcome(runPipeline(f.steps)), f.letters, f.ran.includes("start:true")]).toEqual([
      ["Stopped", "file_refused_invalid_request"],
      [["file_refused_invalid_request", 1]],
      false,
    ]);
  });

  it("records a step that ran out of retries with its attempts, rethrows, and runs no later step", async () => {
    const f = fakeSteps({ failing: "form", error: new Exhausted("held back") });
    expect([await outcome(runPipeline(f.steps)), f.letters, f.ran]).toEqual([
      ["Exhausted", "held back"],
      [["form_failed", PIPELINE_ATTEMPTS.form]],
      ["tailor", "form"],
    ]);
  });

  it("records one attempt for a step that failed for good at once", async () => {
    const f = fakeSteps({ failing: "start" });
    expect([await outcome(runPipeline(f.steps)), f.letters]).toEqual([
      ["Error", "down"],
      [["start_failed", 1]],
    ]);
  });

  it("records nothing when the workflow is cancelled mid-step", async () => {
    const f = fakeSteps({ failing: "tailor", error: new Cancelled("stop") });
    expect([await outcome(runPipeline(f.steps)), f.letters]).toEqual([["Cancelled", "stop"], []]);
  });
});

describe("runPipeline's answer-draft step (NS-281 slice 3c-2)", () => {
  it("drafts after a package stops for Paul, and never after a filed one", async () => {
    const stopped = fakeSteps({ prepared: { kind: "needs_human" } });
    const filed = fakeSteps({});
    let drafts = 0;
    stopped.steps.draft = async () => {
      drafts++;
    };
    filed.steps.draft = async () => {
      drafts++;
    };
    expect([
      await runPipeline(stopped.steps),
      await runPipeline(filed.steps),
      drafts,
      stopped.letters,
    ]).toEqual([
      { kind: "needs_human" },
      { kind: "submission_started", packageSha256: SHA },
      1,
      [],
    ]);
  });

  it("records a failed draft step's letter and still ends at Paul's needs-you line", async () => {
    const f = fakeSteps({ prepared: { kind: "needs_human" } });
    f.steps.draft = async () => {
      throw new Error("timed out");
    };
    expect([await runPipeline(f.steps), f.letters]).toEqual([
      { kind: "needs_human" },
      [[ANSWER_DRAFT_FAILED, 1]],
    ]);
  });

  it("records nothing when the workflow is cancelled while drafting", async () => {
    const f = fakeSteps({ prepared: { kind: "needs_human" } });
    f.steps.draft = async () => {
      throw new Cancelled("stop");
    };
    expect([await outcome(runPipeline(f.steps)), f.letters]).toEqual([["Cancelled", "stop"], []]);
  });
});

describe("runPipeline's general filler step (NS-316 slice 8b)", () => {
  // The general filler's producer, scripted.
  const withGeneric = (answer: PackageStep | Error) => {
    const f = fakeSteps({ prepared: { kind: "generic" } });
    f.steps.generic = async () => {
      f.ran.push("generic");
      if (answer instanceof Error) throw answer;
      return answer;
    };
    return f;
  };

  it("hands a job with no job-site source to the general filler and ends with its filed package, starting no submission", async () => {
    const f = withGeneric({ kind: "generic_filed" });
    expect([await runPipeline(f.steps), f.ran, f.letters]).toEqual([
      { kind: "generic_filed" },
      ["tailor", "form", "prepare", "generic"],
      [],
    ]);
  });

  it("ends at Paul's needs-you line when the general filler stops for him", async () => {
    const f = withGeneric({ kind: "needs_human" });
    expect([await runPipeline(f.steps), f.letters]).toEqual([{ kind: "needs_human" }, []]);
  });

  it("records the general filler's step that ran out of retries, and fails the run", async () => {
    const f = withGeneric(new Exhausted("held"));
    expect([await outcome(runPipeline(f.steps)), f.letters]).toEqual([
      ["Exhausted", "held"],
      [["generic_failed", PIPELINE_ATTEMPTS.generic]],
    ]);
  });

  it("leaves the job for a later run when the run started before the general filler existed", async () => {
    const f = fakeSteps({ prepared: { kind: "generic" } });
    expect([await runPipeline(f.steps), f.ran, f.letters]).toEqual([
      { kind: "skipped", reason: "not_queued" },
      ["tailor", "form", "prepare"],
      [],
    ]);
  });

  it("stops with a letter if the general filler hands the job back again", async () => {
    const f = withGeneric({ kind: "generic" });
    expect([await outcome(runPipeline(f.steps)), f.letters]).toEqual([
      ["Stopped", "generic_loop"],
      [["generic_loop", 1]],
    ]);
  });

  it("reports a general filler round an earlier run filed without running its step again", async () => {
    const f = withGeneric({ kind: "needs_human" });
    f.steps.prepare = async () => ({ kind: "generic_filed" });
    expect([await runPipeline(f.steps), f.ran]).toEqual([
      { kind: "generic_filed" },
      ["tailor", "form"],
    ]);
  });
});

describe("runPipeline starting a general filler round's submission (NS-316 slice 8c)", () => {
  const filedGeneric = (packageSha256?: string): PackageStep =>
    packageSha256 === undefined
      ? { kind: "generic_filed" }
      : { kind: "generic_filed", packageSha256 };
  const withGeneric = (answer: PackageStep) => {
    const f = fakeSteps({ prepared: { kind: "generic" } });
    f.steps.startsGeneric = true;
    f.steps.generic = async () => {
      f.ran.push("generic");
      return answer;
    };
    return f;
  };

  it("starts the filed general filler round's submission run, which waits for Paul's decision", async () => {
    const f = withGeneric(filedGeneric(SHA));
    expect([await runPipeline(f.steps), f.ran, f.letters]).toEqual([
      { kind: "submission_started", packageSha256: SHA },
      ["tailor", "form", "prepare", "generic", "start:true"],
      [],
    ]);
  });

  it("starts a general filler round an earlier run filed, without filing it again", async () => {
    const f = withGeneric({ kind: "needs_human" });
    f.steps.prepare = async () => filedGeneric(SHA);
    expect([await runPipeline(f.steps), f.ran]).toEqual([
      { kind: "submission_started", packageSha256: SHA },
      ["tailor", "form", "start:true"],
    ]);
  });

  it("leaves the start to the starter when the filed result carries no hash", async () => {
    const f = withGeneric(filedGeneric());
    expect([await runPipeline(f.steps), f.ran]).toEqual([
      { kind: "generic_filed" },
      ["tailor", "form", "prepare", "generic"],
    ]);
  });
});

describe("runPipeline's prepare-again after a cover letter (NS-390 slice 3)", () => {
  // A package that stops, then files once the letter is stored.
  function stopsThenFiles(reprepare: boolean, letter: "drafted" | "none", second?: PackageStep) {
    const f = fakeSteps({});
    let prepares = 0;
    f.steps.prepare = async () => {
      prepares++;
      f.ran.push("prepare");
      return prepares === 1
        ? { kind: "needs_human" }
        : (second ?? { kind: "filed", packageSha256: SHA });
    };
    f.steps.draft = async () => ({ kind: "drafted", letter });
    if (reprepare) f.steps.reprepare = true;
    return f;
  }

  it("prepares once more and starts the round when the draft step stored a letter", async () => {
    const f = stopsThenFiles(true, "drafted");
    expect([await runPipeline(f.steps), f.ran]).toEqual([
      { kind: "submission_started", packageSha256: SHA },
      ["tailor", "form", "prepare", "prepare", "start:true"],
    ]);
  });

  it("prepares once only: a package that still stops waits for Paul", async () => {
    const f = stopsThenFiles(true, "drafted", { kind: "needs_human" });
    expect([await runPipeline(f.steps), f.ran]).toEqual([
      { kind: "needs_human" },
      ["tailor", "form", "prepare", "prepare"],
    ]);
  });

  it("never prepares again without a stored letter, or in a run from before the change", async () => {
    const none = stopsThenFiles(true, "none");
    const older = stopsThenFiles(false, "drafted");
    expect([
      await runPipeline(none.steps),
      none.ran,
      await runPipeline(older.steps),
      older.ran,
    ]).toEqual([
      { kind: "needs_human" },
      ["tailor", "form", "prepare"],
      { kind: "needs_human" },
      ["tailor", "form", "prepare"],
    ]);
  });
});

describe("runPipeline's prepare-again for a general filler job's letter (#816)", () => {
  // A general filler job: the producer stops on the cover letter, then files once it is stored.
  function genericStopsThenFiles(newer: boolean, second?: PackageStep) {
    const f = fakeSteps({ prepared: { kind: "generic" } });
    let runs = 0;
    f.steps.generic = async () => {
      runs++;
      f.ran.push("generic");
      return runs === 1
        ? { kind: "needs_human" }
        : (second ?? { kind: "generic_filed", packageSha256: SHA });
    };
    f.steps.startsGeneric = true;
    f.steps.draft = async () => ({ kind: "drafted", letter: "drafted" });
    f.steps.reprepare = true;
    if (newer) f.steps.genericReprepare = true;
    return f;
  }

  it("hands the job to the general filler once more and starts the filed round", async () => {
    const f = genericStopsThenFiles(true);
    expect([await runPipeline(f.steps), f.ran]).toEqual([
      { kind: "submission_started", packageSha256: SHA },
      ["tailor", "form", "prepare", "generic", "prepare", "generic", "start:true"],
    ]);
  });

  it("files once only: a page that still stops waits for Paul", async () => {
    const f = genericStopsThenFiles(true, { kind: "needs_human" });
    expect([await runPipeline(f.steps), f.ran]).toEqual([
      { kind: "needs_human" },
      ["tailor", "form", "prepare", "generic", "prepare", "generic"],
    ]);
  });

  it("stops as before in a run from before the change", async () => {
    const f = genericStopsThenFiles(false);
    expect([await runPipeline(f.steps), f.ran]).toEqual([
      { kind: "needs_human" },
      ["tailor", "form", "prepare", "generic", "prepare"],
    ]);
  });

  it("records the loop and stops when the producer hands the job over again", async () => {
    const f = genericStopsThenFiles(true, { kind: "generic" });
    await expect(runPipeline(f.steps)).rejects.toThrow("generic_loop");
    expect(f.letters).toEqual([["generic_loop", 1]]);
  });
});
