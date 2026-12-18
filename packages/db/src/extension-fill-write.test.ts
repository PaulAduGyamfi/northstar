import { randomUUID } from "node:crypto";
import { CandidateId } from "@northstar/domain";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Db } from "./db.js";
import { recordExtensionFillEvent } from "./extension-fill-write.js";
import { domainEvent } from "./schema.js";
import { createTestDb, seedApplication } from "./test/pglite.js";

// The one-click fill's own events (NS-522, ADR-0080) on PGlite. Synthetic data only.

let db: Db;
let close: () => Promise<void>;
let candidateId: CandidateId;
let applicationId: string;
const ARM = "00000000000000a1";

beforeEach(async () => {
  ({ db, close } = await createTestDb());
  const seeded = await seedApplication(db, "queued");
  candidateId = CandidateId.parse(seeded.candidateId);
  applicationId = seeded.applicationId;
});

afterEach(async () => {
  await close();
});

const events = () =>
  db
    .select({
      type: domainEvent.type,
      actor: domainEvent.actor,
      aggregate: domainEvent.aggregate,
      payload: domainEvent.payload,
    })
    .from(domainEvent)
    .where(eq(domainEvent.candidateId, candidateId));

describe("recordExtensionFillEvent (NS-522)", () => {
  it("records Paul's arm once per arm, on the application, with its id only", async () => {
    const armed = { type: "extension.fill_armed" as const, applicationId, armKey: ARM };
    await recordExtensionFillEvent(db, candidateId, armed);
    await recordExtensionFillEvent(db, candidateId, armed);
    expect(await events()).toEqual([
      {
        type: "extension.fill_armed",
        actor: "user",
        aggregate: `application:${applicationId}`,
        payload: { applicationId },
      },
    ]);
  });

  it("records a reused arm and a lockout as the system's", async () => {
    await recordExtensionFillEvent(db, candidateId, {
      type: "extension.arm_reused",
      applicationId,
      armKey: ARM,
    });
    await recordExtensionFillEvent(db, candidateId, {
      type: "extension.match_throttled",
      lockoutKey: ARM,
      misses: 5,
    });
    expect(await events()).toEqual([
      {
        type: "extension.arm_reused",
        actor: "system",
        aggregate: `application:${applicationId}`,
        payload: { applicationId },
      },
      {
        type: "extension.match_throttled",
        actor: "system",
        aggregate: `candidate:${candidateId}`,
        payload: { misses: 5 },
      },
    ]);
  });

  it("refuses another candidate's application and a malformed key, storing nothing", async () => {
    const other = randomUUID();
    expect([
      await recordExtensionFillEvent(db, candidateId, {
        type: "extension.fill_armed",
        applicationId: other,
        armKey: ARM,
      }),
      await recordExtensionFillEvent(db, candidateId, {
        type: "extension.fill_armed",
        applicationId,
        armKey: "not-a-key",
      }),
      (await events()).length,
    ]).toEqual([
      { ok: false, error: { kind: "NotFound" } },
      { ok: false, error: { kind: "InvalidInput" } },
      0,
    ]);
  });
});
