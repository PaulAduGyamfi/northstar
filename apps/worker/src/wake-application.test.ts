import { CandidateId } from "@northstar/domain";
import { type Client, WorkflowIdConflictPolicy, WorkflowIdReusePolicy } from "@temporalio/client";
import { describe, expect, it } from "vitest";
import { startJobPipeline, type TemporalPort, temporalPort } from "./client.js";
import { pipelineReady, startQueuedApplication } from "./wake-application.js";

const candidateId = CandidateId.parse("7a22f654-a7ed-41db-9bdf-a9a62b3a236c");
const applicationId = "a76035ea-d2ab-43b8-9d3a-c8084da56951";

describe("startQueuedApplication", () => {
  it("starts only the requested queued application with its retry key", async () => {
    const starts: { workflowId: string; args: unknown[] }[] = [];
    const port = {
      start: async (_type: string, options: { workflowId: string; args: unknown[] }) => {
        starts.push(options);
        return { started: true };
      },
    } as unknown as TemporalPort;
    const work = {
      toPrepare: [
        { applicationId: "3c66f87b-d85f-438b-af58-ecccd8e39809", rounds: 0 },
        { applicationId, rounds: 2, resumeKey: "handoff-1" },
      ],
      openRounds: [],
    };
    expect(await startQueuedApplication(work, port, candidateId, applicationId, "2026-12-13")).toBe(
      true,
    );
    expect(starts).toEqual([
      {
        workflowId: `pipeline:${applicationId}:2:2026-12-13:resume:handoff-1`,
        args: [{ candidateId, applicationId }],
        reuse: "existing",
      },
    ]);
  });

  it("does not start a withdrawn or absent application", async () => {
    const port = {
      start: async () => {
        throw new Error("should not start");
      },
    } as unknown as TemporalPort;
    expect(
      await startQueuedApplication(
        { toPrepare: [], openRounds: [] },
        port,
        candidateId,
        applicationId,
        "2026-12-13",
      ),
    ).toBe(false);
  });

  it("restarts a closed attempt and shares one active attempt across concurrent clicks", async () => {
    let state: "closed" | "running" = "closed";
    let runs = 1;
    const ids = new Set<string>();
    const client = {
      workflow: {
        start: async (
          _type: string,
          options: {
            workflowId: string;
            workflowIdConflictPolicy: unknown;
            workflowIdReusePolicy: unknown;
          },
        ) => {
          expect(options.workflowIdConflictPolicy).toBe(WorkflowIdConflictPolicy.USE_EXISTING);
          expect(options.workflowIdReusePolicy).toBe(WorkflowIdReusePolicy.ALLOW_DUPLICATE);
          ids.add(options.workflowId);
          if (state === "closed") {
            runs++;
            state = "running";
          }
          return {};
        },
      },
    } as unknown as Client;
    const work = { toPrepare: [{ applicationId, rounds: 0 }], openRounds: [] };
    const wake = () =>
      startQueuedApplication(work, temporalPort(client), candidateId, applicationId, "2026-12-13");
    expect(await Promise.all([wake(), wake(), wake()])).toEqual([true, true, true]);
    expect(runs).toBe(2);
    expect(await wake()).toBe(true);
    expect(runs).toBe(2);
    state = "closed";
    expect(await wake()).toBe(true);
    expect(runs).toBe(3);
    expect(ids.size).toBe(1);
  });

  it("keeps the scheduled starter from restarting a completed attempt", async () => {
    const port = {
      start: async (_type: string, options: { reuse: string }) => {
        expect(options.reuse).toBe("reject");
        return { started: false };
      },
    } as unknown as TemporalPort;
    expect(
      await startJobPipeline(port, { candidateId, applicationId }, { round: 0, day: "2026-12-13" }),
    ).toEqual({ ok: false, error: { kind: "AlreadyStarted" } });
  });

  it("does not report success when Temporal cannot start the attempt", async () => {
    const port = {
      start: async () => {
        throw new Error("unavailable");
      },
    } as unknown as TemporalPort;
    await expect(
      startQueuedApplication(
        { toPrepare: [{ applicationId, rounds: 0 }], openRounds: [] },
        port,
        candidateId,
        applicationId,
        "2026-12-13",
      ),
    ).rejects.toThrow("unavailable");
  });

  it("requires a fresh enabled pipeline heartbeat before claiming immediate work", () => {
    expect(pipelineReady([])).toBe(false);
    expect(pipelineReady([{ queue: "pipeline", enabled: false, secondsSinceSeen: 0 }])).toBe(false);
    expect(pipelineReady([{ queue: "pipeline", enabled: true, secondsSinceSeen: 181 }])).toBe(
      false,
    );
    expect(pipelineReady([{ queue: "apply-browser", enabled: true, secondsSinceSeen: 0 }])).toBe(
      false,
    );
    expect(pipelineReady([{ queue: "pipeline", enabled: true, secondsSinceSeen: 0 }])).toBe(true);
  });
});
