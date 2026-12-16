import type { PrepareResult } from "@northstar/pipeline";
import { ApplicationFailure } from "@temporalio/common";
import { describe, expect, it } from "vitest";
import { createGenericPrepareActivities } from "./generic-prepare.js";

// The general filler's producer activity on the browser pool (NS-316 slice 8b), on a fake
// producer: only ids and codes come back. Synthetic ids only.

const CANDIDATE = "00000000-0000-4000-8000-0000000000c1";
const APP = "00000000-0000-4000-8000-0000000000a1";
const args = { candidateId: CANDIDATE, applicationId: APP };

const activity = (answer: PrepareResult | Error) =>
  createGenericPrepareActivities({
    prepare: async () => {
      if (answer instanceof Error) throw answer;
      return answer;
    },
  }).prepareGenericPackage;

async function failureOf(call: Promise<unknown>): Promise<unknown> {
  try {
    return { resolved: await call };
  } catch (error) {
    return error instanceof ApplicationFailure ? [error.type, error.nonRetryable] : "other";
  }
}

describe("prepareGenericPackage (NS-316 slice 8b)", () => {
  it("answers a filed package as a general filler round with its hash, so its run can start (slice 8c)", async () => {
    const filed: PrepareResult = {
      kind: "filed",
      packageId: "00000000-0000-8000-8000-0000000000f1",
      packageSha256: "e".repeat(64),
      requestId: "00000000-0000-4000-8000-0000000000d1",
      autoApproved: false,
      decision: null,
      replayed: false,
    };
    expect(await activity(filed)(args)).toEqual({
      kind: "generic_filed",
      packageSha256: "e".repeat(64),
    });
  });

  it("passes Paul being needed and a refusal on as codes", async () => {
    expect([
      await activity({ kind: "needs_human", reasons: { not_a_form: 1 }, recorded: true })(args),
      await activity({ kind: "file_refused", reason: "InvalidRequest" })(args),
    ]).toEqual([
      { kind: "needs_human" },
      { kind: "stopped", reasonCode: "file_refused_invalid_request" },
    ]);
  });

  it("fails the attempt to be retried while the apply host's breaker holds the read back", async () => {
    expect(await failureOf(activity({ kind: "held", retryAt: null })(args))).toEqual([
      "HeldBack",
      false,
    ]);
  });

  it("passes the site's retry time to Temporal without sleeping in the browser pool", async () => {
    const retryAt = new Date(Date.now() + 120_000);
    await expect(activity({ kind: "held", retryAt })(args)).rejects.toMatchObject({
      type: "HeldBack",
      nextRetryDelay: expect.any(Number),
    });
  });

  it("refuses ids that aren't uuids for good, and keeps a raw error's message out", async () => {
    const raw = new Error("insert failed: test@example.com");
    expect([
      await failureOf(activity({ kind: "generic" })({ candidateId: "x", applicationId: APP })),
      await failureOf(activity(raw)(args)),
    ]).toEqual([
      ["InvalidInput", true],
      ["StepError", false],
    ]);
  });
});
