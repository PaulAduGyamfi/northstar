import { randomUUID } from "node:crypto";
import { CandidateId } from "@northstar/domain";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Db } from "./db.js";
import { readRequestFacts } from "./request-facts-read.js";
import { candidate } from "./schema.js";
import { packageFixture } from "./test/package-fixture.js";
import { createTestDb, setGateClock } from "./test/pglite.js";

// To approve's reasons read from a request's stored facts (NS-419). Synthetic data only.

const NOW = new Date("2026-12-10T12:00:00Z");

let db: Db;
let close: () => Promise<void>;
let candidateId: CandidateId;

beforeEach(async () => {
  ({ db, close } = await createTestDb());
  const [c] = await db.insert(candidate).values({ displayName: "Test Candidate" }).returning();
  if (!c) throw new Error("no candidate");
  candidateId = CandidateId.parse(c.id);
  await setGateClock(db, NOW);
});

afterEach(() => close());

describe("readRequestFacts (NS-419)", () => {
  it("counts the written answers that are new and says the form went out before", async () => {
    const fx = await packageFixture(db, candidateId, { now: NOW });
    const filed = await fx.file({ fields: { question_1: "I like small teams" } });
    if (!filed.ok) throw new Error(filed.error.kind);
    const facts = await readRequestFacts(db, candidateId, [filed.value.requestId]);
    expect(facts.get(filed.value.requestId)).toEqual({
      formSeenBefore: true,
      adapter: "known",
      newWrittenAnswers: 1,
    });
  });

  it("reads nothing for an id that isn't the candidate's request", async () => {
    const facts = await readRequestFacts(db, candidateId, [randomUUID(), "not-a-uuid"]);
    expect([...facts]).toEqual([]);
  });
});
