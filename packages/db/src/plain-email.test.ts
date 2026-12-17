import { randomUUID } from "node:crypto";
import { CandidateId } from "@northstar/domain";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Db } from "./db.js";
import { PLAIN_EMAIL_SET, readPlainEmail, setPlainEmail } from "./plain-email-write.js";
import { domainEvent } from "./schema.js";
import { createTestDb, seedApplication } from "./test/pglite.js";

// Applying with a plain email address (NS-479): an event on the candidate, no table.

let db: Db;
let close: () => Promise<void>;
let candidateId: CandidateId;

beforeEach(async () => {
  ({ db, close } = await createTestDb());
  candidateId = CandidateId.parse((await seedApplication(db, "discovered")).candidateId);
});

afterEach(async () => {
  await close();
});

const choices = () =>
  db
    .select({ payload: domainEvent.payload, actor: domainEvent.actor })
    .from(domainEvent)
    .where(eq(domainEvent.type, PLAIN_EMAIL_SET));

describe("the plain email setting (NS-479)", () => {
  it("is off until Paul turns it on, and reads the newest choice", async () => {
    const before = await readPlainEmail(db, candidateId);
    await setPlainEmail(db, { candidateId, on: true });
    const on = await readPlainEmail(db, candidateId);
    await setPlainEmail(db, { candidateId, on: false });
    expect([before, on, await readPlainEmail(db, candidateId)]).toEqual([false, true, false]);
  });

  it("stores the same choice once, with the choice only and Paul as the actor", async () => {
    const first = await setPlainEmail(db, { candidateId, on: true });
    const again = await setPlainEmail(db, { candidateId, on: true });
    expect([first.saved, again.saved, await choices()]).toEqual([
      true,
      false,
      [{ payload: { on: true }, actor: "user" }],
    ]);
  });

  it("never reads another actor's event or a malformed payload as on", async () => {
    const write = (actor: "system" | "user", payload: Record<string, unknown>) =>
      db.insert(domainEvent).values({
        id: randomUUID(),
        candidateId,
        aggregate: `candidate:${candidateId}`,
        type: PLAIN_EMAIL_SET,
        actor,
        reason: "test",
        inputsSummary: "",
        payload,
        links: [],
        traceId: null,
        idempotencyKey: `other:${randomUUID()}`,
        occurredAt: new Date(),
      });
    await write("system", { on: true });
    const bySystem = await readPlainEmail(db, candidateId);
    await write("user", { on: "yes" });
    expect([bySystem, await readPlainEmail(db, candidateId)]).toEqual([false, false]);
  });
});
