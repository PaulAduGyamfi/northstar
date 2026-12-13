import { CandidateId } from "@northstar/domain";
import { describe, expect, it } from "vitest";
import type { TemporalPort } from "./client.js";
import { startQueuedApplication } from "./wake-application.js";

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
        reuse: "reject",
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

  it("treats an existing run as successfully woken", async () => {
    const port = { start: async () => ({ started: false }) } as unknown as TemporalPort;
    expect(
      await startQueuedApplication(
        { toPrepare: [{ applicationId, rounds: 0 }], openRounds: [] },
        port,
        candidateId,
        applicationId,
        "2026-12-13",
      ),
    ).toBe(true);
  });
});
