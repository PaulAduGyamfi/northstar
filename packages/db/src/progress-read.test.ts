import { randomUUID } from "node:crypto";
import { ApplicationId, CandidateId } from "@northstar/domain";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Db } from "./db.js";
import { recordPackageNeedsHuman } from "./package-write.js";
import { readApplicationProgress, readStepStartedAt } from "./progress-read.js";
import { application, domainEvent } from "./schema.js";
import { packageFixture } from "./test/package-fixture.js";
import { createTestDb, seedApplication } from "./test/pglite.js";
import { transitionApplication } from "./transition-application.js";

// Live progress facts (NS-318 slice 2b), on PGlite with synthetic rows only.
let db: Db;
let close: () => Promise<void>;
let candidateId: CandidateId;
let applicationId: string;

beforeEach(async () => {
  ({ db, close } = await createTestDb());
  const seeded = await seedApplication(db, "queued");
  candidateId = CandidateId.parse(seeded.candidateId);
  applicationId = seeded.applicationId;
});

afterEach(async () => {
  await close();
});

const stop = (reasons: Record<string, number>, basis = "a") =>
  recordPackageNeedsHuman(db, {
    candidateId,
    applicationId,
    reasons,
    basis: basis.repeat(64),
  });

describe("readApplicationProgress", () => {
  it("says an application with no tailored resume and no stop is neither", async () => {
    const facts = await readApplicationProgress(db, candidateId, [applicationId]);
    expect(facts.get(applicationId)).toEqual({ tailored: false, needs: null });
  });

  it("says an application whose job has a tailored resume is tailored", async () => {
    const fixture = await packageFixture(db, candidateId);
    const facts = await readApplicationProgress(db, candidateId, [fixture.applicationId]);
    expect(facts.get(fixture.applicationId)).toEqual({
      tailored: true,
      tailoredAt: expect.any(Date),
      needs: null,
    });
  });

  it("doesn't count a resume tailored for another of the candidate's jobs", async () => {
    await packageFixture(db, candidateId);
    const facts = await readApplicationProgress(db, candidateId, [applicationId]);
    expect(facts.get(applicationId)?.tailored).toBe(false);
  });

  it("doesn't count a resume tailored for the job before the application began", async () => {
    const fixture = await packageFixture(db, candidateId);
    await db
      .update(application)
      .set({ createdAt: new Date(Date.now() + 60_000) })
      .where(eq(application.id, fixture.applicationId));
    const facts = await readApplicationProgress(db, candidateId, [fixture.applicationId]);
    expect(facts.get(fixture.applicationId)?.tailored).toBe(false);
    expect(facts.get(fixture.applicationId)?.tailoredAt).toBeUndefined();
  });

  it("gives the package step's stop with its reason codes and counts", async () => {
    await stop({ no_phone: 1, no_bank_answer: 2 });
    const facts = await readApplicationProgress(db, candidateId, [applicationId]);
    expect(facts.get(applicationId)?.needs).toEqual({ no_bank_answer: 2, no_phone: 1 });
  });

  it("gives only the newest stop when the package step stopped twice", async () => {
    await stop({ no_phone: 1 }, "a");
    await stop({ no_contact: 1 }, "b");
    const facts = await readApplicationProgress(db, candidateId, [applicationId]);
    expect(facts.get(applicationId)?.needs).toEqual({ no_contact: 1 });
  });

  it("drops a stop once the application has moved on since", async () => {
    await stop({ no_phone: 1 });
    const moved = await transitionApplication(db, {
      candidateId,
      applicationId: ApplicationId.parse(applicationId),
      from: "queued",
      to: "package_ready",
      actor: "system",
      reason: "The package is ready",
      inputsSummary: "",
      links: [],
      idempotencyKey: `application:${applicationId}:test:package_ready`,
    });
    if (!moved.ok) throw new Error(moved.error.kind);
    const facts = await readApplicationProgress(db, candidateId, [applicationId]);
    expect(facts.get(applicationId)).toEqual({ tailored: false, needs: null });
  });

  it("gives the stop again when the same stop is met after the application moved (NS-492)", async () => {
    await stop({ unmapped_required: 1 });
    const moved = await transitionApplication(db, {
      candidateId,
      applicationId: ApplicationId.parse(applicationId),
      from: "queued",
      to: "package_ready",
      actor: "system",
      reason: "The package is ready",
      inputsSummary: "",
      links: [],
      idempotencyKey: `application:${applicationId}:test:package_ready`,
    });
    if (!moved.ok) throw new Error(moved.error.kind);
    await stop({ unmapped_required: 1 });
    const facts = await readApplicationProgress(db, candidateId, [applicationId]);
    expect(facts.get(applicationId)?.needs).toEqual({ unmapped_required: 1 });
  });

  it("never reads another candidate's application", async () => {
    const other = await seedApplication(db, "queued");
    const facts = await readApplicationProgress(db, candidateId, [other.applicationId]);
    expect(facts.size).toBe(0);
  });

  it("skips malformed and unknown ids", async () => {
    const facts = await readApplicationProgress(db, candidateId, [
      "not-a-uuid",
      `${applicationId}' or '1'='1`,
      randomUUID(),
    ]);
    expect(facts.size).toBe(0);
  });
});

describe("readStepStartedAt", () => {
  const move = (to: "package_ready" | "awaiting_approval", from: "queued" | "package_ready") =>
    transitionApplication(db, {
      candidateId,
      applicationId: ApplicationId.parse(applicationId),
      from,
      to,
      actor: "system",
      reason: "Moved for a test",
      inputsSummary: "",
      links: [],
      idempotencyKey: `application:${applicationId}:test:${to}`,
    });

  it("gives the application's creation time before any status move", async () => {
    const [row] = await db
      .select({ createdAt: application.createdAt })
      .from(application)
      .where(eq(application.id, applicationId));
    const started = await readStepStartedAt(db, candidateId, [applicationId]);
    expect(started.get(applicationId)).toEqual(row?.createdAt);
  });

  it("keeps the queue entry through filing while the displayed step is still filling", async () => {
    const before = await readStepStartedAt(db, candidateId, [applicationId]);
    await move("package_ready", "queued");
    const after = await readStepStartedAt(db, candidateId, [applicationId]);
    expect(after.get(applicationId)).toEqual(before.get(applicationId));
  });

  it("gives the time of the newest status move", async () => {
    await move("package_ready", "queued");
    await move("awaiting_approval", "package_ready");
    const [newest] = await db
      .select({ at: domainEvent.occurredAt })
      .from(domainEvent)
      .where(eq(domainEvent.idempotencyKey, `application:${applicationId}:test:awaiting_approval`));
    const started = await readStepStartedAt(db, candidateId, [applicationId]);
    expect(started.get(applicationId)).toEqual(newest?.at);
  });

  it("doesn't count a package stop as a new step", async () => {
    await move("package_ready", "queued");
    const before = (await readStepStartedAt(db, candidateId, [applicationId])).get(applicationId);
    await stop({ no_phone: 1 });
    const after = (await readStepStartedAt(db, candidateId, [applicationId])).get(applicationId);
    expect(after).toEqual(before);
  });

  it("never reads another candidate's application", async () => {
    const other = await seedApplication(db, "queued");
    const started = await readStepStartedAt(db, candidateId, [other.applicationId]);
    expect(started.size).toBe(0);
  });
});
