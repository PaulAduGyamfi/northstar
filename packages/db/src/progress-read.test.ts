import { randomUUID } from "node:crypto";
import { ApplicationId, CandidateId } from "@northstar/domain";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Db } from "./db.js";
import { recordPackageNeedsHuman } from "./package-write.js";
import { readApplicationProgress } from "./progress-read.js";
import { application } from "./schema.js";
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
    expect(facts.get(fixture.applicationId)).toEqual({ tailored: true, needs: null });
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
