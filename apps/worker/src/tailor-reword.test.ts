import { type Db, setKillSwitch } from "@northstar/db";
import { createTestDb, seedApplication } from "@northstar/db/testing";
import { CandidateId } from "@northstar/domain";
import { HeldBack, type MessagesClient } from "@northstar/llm";
import type { MasterResume, TailorJob } from "@northstar/profile";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { MAX_TAILOR_REWORDS_PER_DAY, tailorRewordPort } from "./wiring.js";

// The tailor step's model rewording (NS-187) through the worker's own wiring, on PGlite: the real
// gateway, guard and spend meter, with a fake Claude client. Invented people and jobs only.

let db: Db;
let close: () => Promise<void>;
let candidateId: CandidateId;

beforeEach(async () => {
  ({ db, close } = await createTestDb());
  const seeded = await seedApplication(db, "queued");
  candidateId = CandidateId.parse(seeded.candidateId);
});
afterEach(() => close());

const llm = { llm: { apiKey: "test-key" }, budget: { dailyUsd: null, monthlyUsd: null } };

const master: MasterResume = {
  roles: [
    {
      id: "role-1",
      employer: "Example Payments",
      title: "Software Engineer",
      startMonth: "2021-03",
      endMonth: null,
      isCurrent: true,
    },
  ],
  education: [],
  atoms: [
    {
      id: "atom-1",
      roleId: "role-1",
      what: "Made payment retries idempotent",
      how: ["Go"],
      sourceQuote: "• Made payment retries idempotent in Go.",
    },
  ],
  skills: ["Go"],
};
const job: TailorJob = { title: "Backend Engineer", requirements: ["Go"], niceToHaves: [] };

describe("tailorRewordPort", () => {
  it("asks Claude nothing while agent:resume-tailor is paused, so the tailor keeps its own resume", async () => {
    const switched = await setKillSwitch(db, {
      candidateId,
      subsystem: "agent:resume-tailor",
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
    const reword = tailorRewordPort(db, llm, client)(candidateId);
    const outcome = await reword(master, job, 1).then(
      () => "answered",
      (error: unknown) => (error instanceof HeldBack ? "held_back" : "other"),
    );
    expect([outcome, calls]).toEqual(["held_back", 0]);
  });

  it("asks Claude once when the switch is on", async () => {
    let calls = 0;
    const client: MessagesClient = {
      create: async () => {
        calls++;
        throw new Error("no answer");
      },
    };
    const reword = tailorRewordPort(db, llm, client)(candidateId);
    await reword(master, job, 1).catch(() => undefined);
    expect(calls).toBe(1);
  });

  it("asks Claude nothing once the day's rewordings are used up, and says capped", async () => {
    let calls = 0;
    const client: MessagesClient = {
      create: async () => {
        calls++;
        throw new Error("the client must not be called");
      },
    };
    const used = async () => MAX_TAILOR_REWORDS_PER_DAY;
    const reword = tailorRewordPort(db, llm, client, used)(candidateId);
    expect([await reword(master, job, 1), calls]).toEqual(["capped", 0]);
  });

  it("asks Claude while one rewording is left today", async () => {
    let calls = 0;
    const client: MessagesClient = {
      create: async () => {
        calls++;
        throw new Error("no answer");
      },
    };
    const oneLeft = async () => MAX_TAILOR_REWORDS_PER_DAY - 1;
    const reword = tailorRewordPort(db, llm, client, oneLeft)(candidateId);
    await reword(master, job, 1).catch(() => undefined);
    expect(calls).toBe(1);
  });
});
