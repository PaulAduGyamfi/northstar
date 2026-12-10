import { type Db, recordLlmSpend, setKillSwitch } from "@northstar/db";
import { createTestDb, seedApplication } from "@northstar/db/testing";
import { CandidateId } from "@northstar/domain";
import { HeldBack, type MessagesClient } from "@northstar/llm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  ConfirmDailyLimit,
  confirmPorts,
  MAX_CONFIRM_CALLS_PER_DAY,
  QUESTION_CONFIRM_ROUTE,
} from "./wiring.js";

// The question-confirm step through the worker's own wiring (NS-374 item 10), on PGlite: the real
// gateway, guard and spend meter, with a fake Claude client that must never be reached.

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
// Code leaves this label new, with close catalog questions, so a call would go out.
const CLOSE = "What drew you to us?";

function countingClient() {
  const counter = { calls: 0 };
  const client: MessagesClient = {
    create: async () => {
      counter.calls++;
      throw new Error("the client must not be called");
    },
  };
  return { counter, client };
}

const outcomeOf = (promise: Promise<unknown>) =>
  promise.then(
    () => "answered",
    (error: unknown) =>
      error instanceof ConfirmDailyLimit
        ? "daily_limit"
        : error instanceof HeldBack
          ? "held_back"
          : "other",
  );

describe("confirmPorts", () => {
  it("asks Claude nothing while agent:question-confirm is paused", async () => {
    const switched = await setKillSwitch(db, {
      candidateId,
      subsystem: "agent:question-confirm",
      enabled: false,
      actor: "user",
      reason: "Paused while testing",
    });
    if (!switched.ok) throw new Error(switched.error.kind);
    const { counter, client } = countingClient();
    const confirm = confirmPorts(db, llm, client)(candidateId);
    expect([await outcomeOf(confirm(CLOSE)), counter.calls]).toEqual(["held_back", 0]);
  });

  it("asks Claude nothing once the day's confirm calls are used up", async () => {
    for (let i = 0; i < MAX_CONFIRM_CALLS_PER_DAY; i++)
      await recordLlmSpend(db, { candidateId, route: QUESTION_CONFIRM_ROUTE, costUsd: 0.001 });
    const { counter, client } = countingClient();
    const confirm = confirmPorts(db, llm, client)(candidateId);
    expect([await outcomeOf(confirm(CLOSE)), counter.calls]).toEqual(["daily_limit", 0]);
  });
});
