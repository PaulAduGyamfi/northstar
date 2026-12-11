import { type Db, recordCallOutcome } from "@northstar/db";
import { createTestDb, seedApplication } from "@northstar/db/testing";
import { CandidateId, FAILURE_THRESHOLD } from "@northstar/domain";
import type { CallGuard } from "@northstar/llm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { draftWriterPorts, prepWriterPorts } from "./write-ports.js";

// The writers' stored ports (NS-428): the breaker read before a claim is the stored one, by the
// dependency name each writer asks for. On PGlite.

const guard: CallGuard = {
  isOn: async () => true,
  acquire: async () => ({ allowed: true, probe: false }),
  report: async () => {},
};

describe("the writers' refusedUntil port", () => {
  let db: Db;
  let close: () => Promise<void>;
  let candidateId: CandidateId;

  beforeEach(async () => {
    ({ db, close } = await createTestDb());
    candidateId = CandidateId.parse((await seedApplication(db, "submitted")).candidateId);
  });
  afterEach(() => close());

  // Fails the dependency's stored breaker until it opens.
  async function open(dependency: string) {
    for (let i = 0; i < FAILURE_THRESHOLD; i++) {
      await recordCallOutcome(db, {
        candidateId,
        dependency,
        outcome: { ok: false, error: "TimeoutError" },
      });
    }
  }

  it("says until when the stored gmail breaker would refuse the draft writer, and null otherwise", async () => {
    const refused = draftWriterPorts(db, guard).refusedUntil;
    const neverStored = await refused?.(candidateId, "gmail");
    await open("gmail");
    const opened = await refused?.(candidateId, "gmail");
    expect([neverStored, opened instanceof Date, await refused?.(candidateId, "calendar")]).toEqual(
      [null, true, null],
    );
  });

  it("reads the stored calendar breaker for the prep writer", async () => {
    await open("calendar");
    const until = await prepWriterPorts(db, guard).refusedUntil?.(candidateId, "calendar");
    expect(until !== null && until !== undefined && until.getTime() > Date.now()).toBe(true);
  });
});
