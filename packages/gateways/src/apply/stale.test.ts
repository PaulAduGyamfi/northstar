import type { SubmissionView } from "@northstar/db";
import { CandidateId, err, ok } from "@northstar/domain";
import { describe, expect, it } from "vitest";
import { ApplyInvariantError, type SweepPorts, sweepStaleClaims } from "./stale.js";

// The sweep's failure handling on fakes; its behavior on the real write paths is in
// sweep-db.test.ts.

const CANDIDATE = CandidateId.parse("00000000-0000-4000-8000-000000000001");
const APP_A = "00000000-0000-4000-8000-00000000000a";
const APP_B = "00000000-0000-4000-8000-00000000000b";

const claim = (submissionId: string, applicationId: string): SubmissionView => ({
  submissionId,
  applicationId,
  decisionId: "00000000-0000-4000-8000-0000000000dd",
  ats: "greenhouse",
  status: "in_progress",
  reason: null,
  startedAt: new Date("2026-11-25T12:00:00Z"),
  finishedAt: null,
});

describe("sweepStaleClaims", () => {
  it("closes every other stale claim when one fails, then throws that failure", async () => {
    const recorded: string[] = [];
    const ports: SweepPorts = {
      listStaleClaims: async () => [claim("sub-a", APP_A), claim("sub-b", APP_B)],
      listHalfClosedClaims: async () => [],
      listHalfFinishedClaims: async () => [],
      recordNeedsHuman: async (_c, id) => {
        recorded.push(id);
        return ok(claim(id, id === "sub-a" ? APP_A : APP_B));
      },
      // Application A refuses every move; B moves normally.
      transitionApplication: async (input) =>
        input.applicationId === APP_A
          ? err({ kind: "NotFound", applicationId: APP_A })
          : ok({} as never),
    };
    await expect(sweepStaleClaims(ports, CANDIDATE)).rejects.toBeInstanceOf(ApplyInvariantError);
    expect(recorded).toEqual(["sub-a", "sub-b"]);
  });

  it("returns a claim whose move failed once and was repaired later in the same pass", async () => {
    let failOnce = true;
    const ports: SweepPorts = {
      listStaleClaims: async () => [claim("sub-a", APP_A)],
      listHalfClosedClaims: async () => [{ ...claim("sub-a", APP_A), status: "needs_human" }],
      listHalfFinishedClaims: async () => [],
      recordNeedsHuman: async (_c, id) => ok(claim(id, APP_A)),
      transitionApplication: async () => {
        if (failOnce) {
          failOnce = false;
          throw new Error("connection reset");
        }
        return ok({ replayed: false } as never);
      },
    };
    expect(await sweepStaleClaims(ports, CANDIDATE)).toEqual(["sub-a"]);
  });

  // A claim whose ledger says submitted while its application sat at submitting (NS-376).
  const halfEnded = () => [
    {
      submission: { ...claim("sub-a", APP_A), status: "submitted" as const },
      submittedVia: "approved" as const,
    },
  ];

  it.each([true, false])(
    "recovers the original CAPTCHA decision with handoff=%s",
    async (hasHandoff) => {
      const moves: string[] = [];
      const ports: SweepPorts = {
        listStaleClaims: async () => [],
        listHalfClosedClaims: async () => [],
        listHalfFinishedClaims: async () => [
          {
            submission: { ...claim("sub-a", APP_A), status: "needs_human", reason: "captcha" },
            submittedVia: "approved",
            hasHandoff,
          },
        ],
        recordNeedsHuman: async (_c, id) => ok(claim(id, APP_A)),
        transitionApplication: async (input) => {
          moves.push(input.to);
          return ok({ replayed: false } as never);
        },
      };
      await sweepStaleClaims(ports, CANDIDATE);
      expect(moves).toEqual([hasHandoff ? "needs_human" : "withdrawn"]);
    },
  );

  it("leaves alone an application that moved on between the read and the move", async () => {
    const ports: SweepPorts = {
      listStaleClaims: async () => [],
      listHalfClosedClaims: async () => [],
      listHalfFinishedClaims: async () => halfEnded(),
      recordNeedsHuman: async (_c, id) => ok(claim(id, APP_A)),
      transitionApplication: async () =>
        err({
          kind: "StaleStatus",
          applicationId: APP_A,
          expected: "submitting",
          actual: "submitted",
        }),
    };
    expect(await sweepStaleClaims(ports, CANDIDATE)).toEqual([]);
  });

  it("throws when the application is still at submitting but the move is refused", async () => {
    const ports: SweepPorts = {
      listStaleClaims: async () => [],
      listHalfClosedClaims: async () => [],
      listHalfFinishedClaims: async () => halfEnded(),
      recordNeedsHuman: async (_c, id) => ok(claim(id, APP_A)),
      transitionApplication: async () =>
        err({
          kind: "StaleStatus",
          applicationId: APP_A,
          expected: "submitting",
          actual: "submitting",
        }),
    };
    await expect(sweepStaleClaims(ports, CANDIDATE)).rejects.toBeInstanceOf(ApplyInvariantError);
  });
});
