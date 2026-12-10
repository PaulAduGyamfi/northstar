import type { PipelineWork, RedriveRound } from "@northstar/db";
import { CandidateId, err, ok } from "@northstar/domain";
import { ApplicationFailure } from "@temporalio/common";
import { describe, expect, it } from "vitest";
import {
  createStarterActivities,
  MAX_PIPELINE_STARTS_PER_PASS,
  missedRoundLetter,
  type StarterPorts,
  starterLetter,
} from "./starter.js";

// The job pipeline's starter pass (NS-280 slice 3) on fakes.

const CANDIDATE = "00000000-0000-4000-8000-0000000000c1";
const app = (n: number) => `00000000-0000-4000-8000-${n.toString().padStart(12, "0")}`;
const SHA = "e".repeat(64);
const QUEUED = {
  queued: 1,
  replayed: 0,
  capped: 0,
  missing: 0,
  taken: 0,
  sameCompany: 0,
  cantPrepare: 0,
  tooOld: 0,
  duplicate: 0,
};

function fakes(options: {
  on?: boolean;
  work?: PipelineWork;
  failStart?: string;
  existing?: string[];
  existingSubmissions?: string[];
  missed?: { applicationId: string; packageSha256: string }[];
  known?: string[];
  redrive?: RedriveRound[];
  // How the redrive's start answers: started, an earlier run, or a throw.
  redriveStart?: "started" | "ended" | "throws";
}) {
  const starts: unknown[] = [];
  const missedLetters: unknown[] = [];
  const redriveStarts: unknown[] = [];
  const redriveRecords: unknown[] = [];
  const calls: { queue: number[]; pipelines: unknown[]; submissions: unknown[] } = {
    queue: [],
    pipelines: [],
    submissions: [],
  };
  const ports: StarterPorts = {
    setting: async () => (options.on === false ? { on: false } : { on: true, dailyCap: 7 }),
    queue: async (_c, cap) => {
      calls.queue.push(cap);
      return QUEUED;
    },
    work: async () =>
      options.work ?? {
        toPrepare: [{ applicationId: app(1), rounds: 1 }],
        openRounds: [{ applicationId: app(2), packageSha256: SHA }],
      },
    startPipeline: async (input, at) => {
      if (input.applicationId === options.failStart) throw new TypeError("connect refused");
      calls.pipelines.push([input, at]);
      return options.existing?.includes(input.applicationId)
        ? err({ kind: "AlreadyStarted" })
        : ok({ workflowId: "w" });
    },
    startSubmission: async (input) => {
      calls.submissions.push(input);
      return options.existingSubmissions?.includes(input.applicationId)
        ? err({ kind: "AlreadyStarted" })
        : ok({ workflowId: "s" });
    },
    today: () => "2026-11-28",
    recordLetter: async () => ok({ status: "recorded", deadLetterId: app(9) }),
    recordStart: async (_c, round) => {
      starts.push(round);
    },
    missedRounds: async () => options.missed ?? [],
    runKnown: async (round) => options.known?.includes(round.applicationId) ?? false,
    recordMissed: async (_c, round) => {
      missedLetters.push(round);
      return ok({ status: "recorded", deadLetterId: app(9) });
    },
    redriveRounds: async () => options.redrive ?? [],
    startRedrive: async (input, at) => {
      if (options.redriveStart === "throws") throw new TypeError("connect refused");
      redriveStarts.push([input, at]);
      return options.redriveStart === "ended"
        ? err({ kind: "NotRunning" })
        : ok({ workflowId: "r", started: true });
    },
    recordRedrive: async (_c, round) => {
      redriveRecords.push(round.deadLetterId);
    },
  };
  return {
    activities: createStarterActivities(ports),
    calls,
    ports,
    starts,
    missedLetters,
    redriveStarts,
    redriveRecords,
  };
}

const ROUND: RedriveRound = {
  deadLetterId: app(30),
  applicationId: app(31),
  packageSha256: SHA,
  decisionId: app(32),
};

describe("startPipelines' redrive (NS-385)", () => {
  it("starts a round Paul asked to try again with its approval, and records it, even while off", async () => {
    const { activities, redriveStarts, redriveRecords } = fakes({ on: false, redrive: [ROUND] });
    expect([
      await activities.startPipelines({ candidateId: CANDIDATE }),
      redriveStarts,
      redriveRecords,
    ]).toEqual([
      { on: false },
      [
        [
          { candidateId: CANDIDATE, applicationId: app(31), packageSha256: SHA },
          { deadLetterId: app(30), decisionId: app(32) },
        ],
      ],
      [app(30)],
    ]);
  });

  it("records a letter whose run already existed and ended, so it is never started again", async () => {
    const { activities, redriveRecords } = fakes({
      on: false,
      redrive: [ROUND],
      redriveStart: "ended",
    });
    await activities.startPipelines({ candidateId: CANDIDATE });
    expect(redriveRecords).toEqual([app(30)]);
  });

  it("records nothing when the start throws, and fails the pass for a retry", async () => {
    const { activities, redriveRecords } = fakes({
      on: false,
      redrive: [ROUND],
      redriveStart: "throws",
    });
    await expect(activities.startPipelines({ candidateId: CANDIDATE })).rejects.toMatchObject({
      type: "StarterStepsFailed",
    });
    expect(redriveRecords).toEqual([]);
  });
});

describe("startPipelines (NS-280 slice 3)", () => {
  it("does nothing at all while the job pipeline is off", async () => {
    const { activities, calls } = fakes({ on: false });
    expect([await activities.startPipelines({ candidateId: CANDIDATE }), calls]).toEqual([
      { on: false },
      { queue: [], pipelines: [], submissions: [] },
    ]);
  });

  it("retries the pass when the setting can't be read, and starts nothing", async () => {
    const { calls } = fakes({});
    const activities = createStarterActivities({
      ...fakes({}).ports,
      setting: async () => {
        throw new TypeError("connect refused");
      },
    });
    await expect(activities.startPipelines({ candidateId: CANDIDATE })).rejects.toMatchObject({
      type: "StepError",
      nonRetryable: false,
    });
    expect(calls).toEqual({ queue: [], pipelines: [], submissions: [] });
  });

  it("queues under the daily cap, starts each queued round's run for today and each open round's submission", async () => {
    const { activities, calls } = fakes({});
    expect([await activities.startPipelines({ candidateId: CANDIDATE }), calls]).toEqual([
      {
        on: true,
        queue: QUEUED,
        pipelines: { started: 1, existing: 0 },
        submissions: { started: 1, existing: 0 },
      },
      {
        queue: [7],
        pipelines: [
          [
            { candidateId: CANDIDATE, applicationId: app(1) },
            { round: 1, day: "2026-11-28" },
          ],
        ],
        submissions: [{ candidateId: CANDIDATE, applicationId: app(2), packageSha256: SHA }],
      },
    ]);
  });

  it("starts at most MAX_PIPELINE_STARTS_PER_PASS new runs a pass, counting ones already started apart", async () => {
    const queued = Array.from({ length: 15 }, (_, i) => ({ applicationId: app(i + 1), rounds: 0 }));
    const { activities } = fakes({
      work: { toPrepare: queued, openRounds: [] },
      existing: [app(1), app(2)],
    });
    const pass = await activities.startPipelines({ candidateId: CANDIDATE });
    expect(pass.on && pass.pipelines).toEqual({
      started: MAX_PIPELINE_STARTS_PER_PASS,
      existing: 2,
    });
  });

  it("tries every start when one fails, then fails the attempt with class names only", async () => {
    const { activities, calls } = fakes({
      work: {
        toPrepare: [
          { applicationId: app(1), rounds: 0 },
          { applicationId: app(2), rounds: 0 },
        ],
        openRounds: [{ applicationId: app(3), packageSha256: SHA }],
      },
      failStart: app(1),
    });
    let failure: unknown;
    try {
      await activities.startPipelines({ candidateId: CANDIDATE });
    } catch (error) {
      failure = error;
    }
    const f = failure as ApplicationFailure;
    expect([
      f instanceof ApplicationFailure && [f.type, f.message, f.nonRetryable],
      calls.pipelines.length,
      calls.submissions.length,
    ]).toEqual([["StarterStepsFailed", "TypeError", false], 1, 1]);
  });
});

describe("rounds the starter started or missed (NS-286)", () => {
  const round = (n: number) => ({ applicationId: app(n), packageSha256: SHA });

  it("records a start for a round it started and for one already started", async () => {
    const { activities, starts } = fakes({
      work: { toPrepare: [], openRounds: [round(2), round(3)] },
      existingSubmissions: [app(3)],
    });
    await activities.startPipelines({ candidateId: CANDIDATE });
    expect(starts).toEqual([round(2), round(3)]);
  });

  it("letters each missed round, while preparing applications is on", async () => {
    const { activities, missedLetters } = fakes({ missed: [round(4), round(5)] });
    const pass = await activities.startPipelines({ candidateId: CANDIDATE });
    expect([pass.on, missedLetters]).toEqual([true, [round(4), round(5)]]);
  });

  it("letters each missed round while it is off too, and starts nothing", async () => {
    const { activities, calls, missedLetters } = fakes({ on: false, missed: [round(4)] });
    expect([
      await activities.startPipelines({ candidateId: CANDIDATE }),
      calls,
      missedLetters,
    ]).toEqual([{ on: false }, { queue: [], pipelines: [], submissions: [] }, [round(4)]]);
  });

  it("records a missed round whose run Temporal knows, held back or started elsewhere, and letters only the other", async () => {
    const { activities, starts, missedLetters } = fakes({
      on: false,
      missed: [round(4), round(5)],
      known: [app(4)],
    });
    await activities.startPipelines({ candidateId: CANDIDATE });
    expect([starts, missedLetters]).toEqual([[round(4)], [round(5)]]);
  });

  it("retries the pass when the missed rounds can't be read while off", async () => {
    const activities = createStarterActivities({
      ...fakes({ on: false }).ports,
      missedRounds: async () => {
        throw new TypeError("connect refused");
      },
    });
    await expect(activities.startPipelines({ candidateId: CANDIDATE })).rejects.toMatchObject({
      type: "StarterStepsFailed",
      message: "TypeError",
      nonRetryable: false,
    });
  });

  it("is a pipeline.round letter on the application, keyed by the round", () => {
    expect(missedRoundLetter(CandidateId.parse(CANDIDATE), round(4))).toEqual({
      candidateId: CANDIDATE,
      kind: "pipeline.round",
      subject: `application:${app(4)}`,
      reasonCode: "round_never_started",
      attempts: 1,
      idempotencyKey: `pipeline.round:${app(4)}:${SHA}`,
    });
  });
});

describe("the starter's dead letter (NS-280 slice 3)", () => {
  it("is a pipeline.start letter on the candidate, keyed by the run", () => {
    expect(starterLetter(CandidateId.parse(CANDIDATE), "pipeline_start:run-1")).toEqual({
      candidateId: CANDIDATE,
      kind: "pipeline.start",
      subject: `candidate:${CANDIDATE}`,
      reasonCode: "start_pass_failed",
      attempts: 3,
      idempotencyKey: "pipeline_start:run-1",
    });
  });
});
