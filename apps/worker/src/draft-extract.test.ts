import { type Db, readExtractableDrafts, saveIngestedJob, setKillSwitch } from "@northstar/db";
import { createTestDb, seedApplication } from "@northstar/db/testing";
import { CandidateId } from "@northstar/domain";
import type { MessagesClient } from "@northstar/llm";
import { emptyFields } from "@northstar/sources";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { draftExtractStep } from "./wiring.js";

// Drafts read again (NS-374 item 32) through the worker's own wiring, on PGlite: the real gateway,
// guard and spend meter, with a fake Claude client. A synthetic posting only.

let db: Db;
let close: () => Promise<void>;
let candidateId: CandidateId;

const llm = { llm: { apiKey: "test-key" }, budget: { dailyUsd: null, monthlyUsd: null } };

beforeEach(async () => {
  ({ db, close } = await createTestDb());
  candidateId = CandidateId.parse((await seedApplication(db, "queued")).candidateId);
  await saveIngestedJob(db, {
    candidateId,
    fields: { ...emptyFields(), description: "Initech | Backend Engineer | Remote" },
    source: {
      url: "https://news.ycombinator.com/item?id=4001",
      method: "text",
      ats: null,
      atsPostingId: null,
    },
    mergeInto: null,
  });
});
afterEach(() => close());

describe("draftExtractStep", () => {
  it("asks Claude nothing while agent:job-extract is paused, and leaves the draft for later", async () => {
    const switched = await setKillSwitch(db, {
      candidateId,
      subsystem: "agent:job-extract",
      enabled: false,
      actor: "user",
      reason: "Paused while testing",
    });
    if (!switched.ok) throw new Error(switched.error.kind);
    let calls = 0;
    const client: MessagesClient = {
      create: async () => {
        calls++;
        throw new Error("the client must not be called");
      },
    };
    const step = await draftExtractStep(db, llm, client)(candidateId);
    expect([step, calls, (await readExtractableDrafts(db, candidateId, 5)).length]).toEqual([
      { kind: "ran", tried: 0, filled: 0, stoppedBy: "HeldBack" },
      0,
      1,
    ]);
  });

  it("stops when Claude doesn't answer, recording nothing, so the next pass tries again", async () => {
    let calls = 0;
    const client: MessagesClient = {
      create: async () => {
        calls++;
        throw new TypeError("fetch failed");
      },
    };
    const step = await draftExtractStep(db, llm, client)(candidateId);
    expect([
      step.kind,
      step.kind === "ran" ? step.tried : null,
      calls > 0,
      (await readExtractableDrafts(db, candidateId, 5)).length,
    ]).toEqual(["ran", 0, true, 1]);
  });
});
