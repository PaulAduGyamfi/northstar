import { type Db, setKillSwitch } from "@northstar/db";
import { createTestDb, seedApplication } from "@northstar/db/testing";
import { CandidateId } from "@northstar/domain";
import { HeldBack, type MessagesClient } from "@northstar/llm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { verificationPickFor, verificationPickPort } from "./wiring.js";

// The verification wait's pick (NS-194) through the worker's own wiring, on PGlite: the real
// gateway, guard and spend meter, with a fake Claude client. Synthetic codes only.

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
const INPUT = {
  body: "Your old code 105577 has expired. Your verification code is 482913.",
  kind: "code" as const,
  candidates: ["105577", "482913"],
};

// A client that counts its calls and never answers: no network.
function countingClient(): { client: MessagesClient; calls: () => number } {
  let calls = 0;
  return {
    client: {
      create: async () => {
        calls++;
        throw new Error("no answer");
      },
    },
    calls: () => calls,
  };
}

describe("verificationPickPort", () => {
  it("asks Claude nothing while agent:verification-extract is paused, so the email goes to Paul", async () => {
    const switched = await setKillSwitch(db, {
      candidateId,
      subsystem: "agent:verification-extract",
      enabled: false,
      actor: "user",
      reason: "Paused while testing",
    });
    if (!switched.ok) throw new Error(switched.error.kind);
    const { client, calls } = countingClient();
    const pick = verificationPickPort(db, llm, client)(candidateId);
    const outcome = await pick(INPUT).then(
      () => "answered",
      (error: unknown) => (error instanceof HeldBack ? "held_back" : "other"),
    );
    expect([outcome, calls()]).toEqual(["held_back", 0]);
  });

  it("asks Claude once for an email with two codes when the switch is on", async () => {
    const { client, calls } = countingClient();
    const pick = verificationPickPort(db, llm, client)(candidateId);
    await pick(INPUT).catch(() => undefined);
    expect(calls()).toBe(1);
  });

  it("asks Claude nothing for an email with only one code", async () => {
    const { client, calls } = countingClient();
    const pick = verificationPickPort(db, llm, client)(candidateId);
    const answer = await pick({ ...INPUT, candidates: ["482913"] });
    expect([answer, calls()]).toEqual([null, 0]);
  });

  it("gives the same pick to the same candidate each time", () => {
    const port = verificationPickPort(db, llm, countingClient().client);
    expect(port(candidateId)).toBe(port(candidateId));
  });
});

describe("verificationPickFor", () => {
  it("binds no pick without a Claude key, so an ambiguous email goes to Paul", () => {
    expect(verificationPickFor(db, null)).toBe(undefined);
  });

  it("binds a pick that asks Claude when a key is set", async () => {
    const { client, calls } = countingClient();
    const pick = verificationPickFor(db, llm, client)?.(candidateId);
    await pick?.(INPUT).catch(() => undefined);
    expect(calls()).toBe(1);
  });
});
