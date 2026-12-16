import { randomUUID } from "node:crypto";
import {
  CandidateId,
  type GenericApplicationPackage,
  genericPackageSha256,
  parseGenericPackage,
} from "@northstar/domain";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { requestApproval } from "./approval-write.js";
import type { Db } from "./db.js";
import { genericApplicationPackage } from "./generic-package-schema.js";
import { recordPostingCheck } from "./liveness-write.js";
import { workerLoopPass } from "./loop-pass-schema.js";
import { recordPackageNeedsHuman } from "./package-write.js";
import { readApplicationPickups } from "./pickup-read.js";
import { readPipelineState, readPipelineWork } from "./pipeline-state-read.js";
import { setKept } from "./queue-actions-write.js";
import { setOriginalOnly } from "./resume-mode.js";
import { readRoundPackage } from "./round-package-read.js";
import * as schema from "./schema.js";
import { packageFixture } from "./test/package-fixture.js";
import { createTestDb, seedApplication } from "./test/pglite.js";

// The pipeline workflow's state reader (NS-280 slice 2) on PGlite. The filed-round case runs in
// packages/pipeline (prepare.test.ts), where a real package is filed.

let db: Db;
let close: () => Promise<void>;

beforeEach(async () => {
  ({ db, close } = await createTestDb());
});

afterEach(() => close());

describe("readPipelineState (NS-280 slice 2)", () => {
  it("gives a queued application's status and job, with no package before any round", async () => {
    const seeded = await seedApplication(db, "queued");
    expect(
      await readPipelineState(db, CandidateId.parse(seeded.candidateId), seeded.applicationId),
    ).toEqual({ status: "queued", jobId: seeded.jobId, packageSha256: null, packageKind: null });
  });

  it("finds nothing for another candidate's application, an unknown id or a malformed one", async () => {
    const seeded = await seedApplication(db, "queued");
    const other = await seedApplication(db, "queued");
    const mine = CandidateId.parse(seeded.candidateId);
    expect([
      await readPipelineState(db, mine, other.applicationId),
      await readPipelineState(db, mine, randomUUID()),
      await readPipelineState(db, mine, "not-a-uuid"),
    ]).toEqual([null, null, null]);
  });

  it("lists queued and package_ready applications to prepare, freshest first, with no open round", async () => {
    const seeded = await seedApplication(db, "queued");
    const candidateId = CandidateId.parse(seeded.candidateId);
    const [newer] = await db
      .insert(schema.application)
      .values({
        candidateId,
        jobId:
          (
            await db
              .insert(schema.job)
              .values({
                candidateId,
                companyId: seeded.companyId,
                title: "Platform Engineer",
                url: "https://jobs.example.com/platform",
              })
              .returning()
          )[0]?.id ?? "",
        status: "package_ready",
        createdAt: new Date(Date.now() + 60_000),
      })
      .returning();
    const work = await readPipelineWork(db, candidateId);
    expect(work).toEqual({
      toPrepare: [
        { applicationId: newer?.id, rounds: 0 },
        { applicationId: seeded.applicationId, rounds: 0 },
      ],
      openRounds: [],
    });
  });

  it("uses the exact starter pass time, never extrapolating from a stale or failed pass", async () => {
    const seeded = await seedApplication(db, "queued");
    const other = await seedApplication(db, "queued");
    const candidateId = CandidateId.parse(seeded.candidateId);
    const eligible = { queued: [seeded.applicationId, other.applicationId], approved: [] };
    const preview = () => readApplicationPickups(db, candidateId, eligible);
    expect(await preview()).toEqual(new Map());
    const pass = new Date(Date.now() - 123_456);
    await db.insert(workerLoopPass).values({
      candidateId,
      loop: "job_pipeline",
      outcome: "ran",
      lastPassAt: pass,
    });
    expect(await preview()).toEqual(
      new Map([[seeded.applicationId, new Date(pass.getTime() + 600_000)]]),
    );
    for (const outcome of ["failed", "off"]) {
      await db.update(workerLoopPass).set({ outcome });
      expect(await preview()).toEqual(new Map());
    }
    for (const lastPassAt of [
      new Date(Date.now() - 600_000),
      new Date(),
      new Date(Date.now() + 60_000),
    ]) {
      await db.update(workerLoopPass).set({ outcome: "ran", lastPassAt });
      expect(await preview()).toEqual(new Map());
    }
  });

  it("ranks a single timeline against the whole queue, including stars and partially filed work", async () => {
    const {
      candidateId: raw,
      applicationId,
      companyId,
      jobId,
    } = await seedApplication(db, "queued");
    const candidateId = CandidateId.parse(raw);
    const preview = () =>
      readApplicationPickups(db, candidateId, { queued: [applicationId], approved: [] });
    await db.insert(workerLoopPass).values({
      candidateId,
      loop: "job_pipeline",
      outcome: "ran",
      lastPassAt: new Date(Date.now() - 60_000),
    });
    const jobs = await db
      .insert(schema.job)
      .values(
        Array.from({ length: 10 }, (_, i) => ({
          candidateId,
          companyId,
          title: "Example role",
          url: `https://jobs.example.com/${i}`,
        })),
      )
      .returning();
    await db.insert(schema.application).values(
      jobs.map(({ id }, i) => ({
        candidateId,
        jobId: id,
        status: i === 0 ? "package_ready" : "queued",
      })),
    );
    expect(await preview()).toEqual(new Map());
    await setKept(db, candidateId, applicationId, true);
    expect((await preview()).has(applicationId)).toBe(true);
    const closed = () =>
      recordPostingCheck(db, { candidateId, jobId, ats: null, outcome: "closed" });
    await closed();
    expect((await preview()).has(applicationId)).toBe(true);
    await closed();
    expect(await preview()).toEqual(new Map());
  });

  it("starts the newer general filler round, never the older round behind it (NS-316 slice 8c)", async () => {
    const [c] = await db.insert(schema.candidate).values({ displayName: "Test" }).returning();
    const candidateId = CandidateId.parse(c?.id);
    const fx = await packageFixture(db, candidateId);
    const packageId = randomUUID();
    const filed = await fx.file({ packageId });
    if (!filed.ok) throw new Error(filed.error.kind);
    const before = (await readPipelineWork(db, candidateId)).openRounds;
    const sha = "b".repeat(64);
    const generic = await requestApproval(db, {
      candidateId,
      kind: "application_package",
      subject: `application_package:${randomUUID()}`,
      contentSha256: sha,
      facts: null,
      actor: "system",
      idempotencyKey: randomUUID(),
    });
    if (!generic.ok) throw new Error(generic.error.kind);
    await db.insert(genericApplicationPackage).values({
      candidateId,
      requestId: generic.value.requestId,
      applicationId: fx.applicationId,
      contentSha256: sha,
      package: { ats: "generic" } as unknown as GenericApplicationPackage,
      createdAt: new Date(Date.now() + 3_600_000),
    });
    expect([before, (await readPipelineWork(db, candidateId)).openRounds]).toEqual([
      [{ applicationId: fx.applicationId, packageSha256: fx.hashOf(packageId) }],
      [{ applicationId: fx.applicationId, packageSha256: sha }],
    ]);
  });
});

it("wakes a stopped application once when resume mode changes", async () => {
  const seeded = await seedApplication(db, "queued");
  const candidateId = CandidateId.parse(seeded.candidateId);
  const key = async () => (await readPipelineWork(db, candidateId)).toPrepare[0]?.resumeKey;
  await setOriginalOnly(db, candidateId, true);
  await recordPackageNeedsHuman(db, {
    candidateId,
    applicationId: seeded.applicationId,
    reasons: { no_resume_file: 1 },
    basis: "a".repeat(64),
  });
  expect(await key()).toBeUndefined();
  await setOriginalOnly(db, candidateId, false);
  const wake = await key();
  expect(wake).toBeTruthy();
  await setOriginalOnly(db, candidateId, false);
  expect(await key()).toBe(wake);
});

describe("readRoundPackage (NS-459)", () => {
  // Opens a round the way the package step's move does: its key names the round's package id.
  const openRound = (candidateId: CandidateId, applicationId: string, packageId: string) =>
    db.insert(schema.domainEvent).values({
      id: randomUUID(),
      candidateId,
      aggregate: `application:${applicationId}`,
      type: "application.package_ready",
      actor: "system",
      reason: "test",
      inputsSummary: "",
      payload: {},
      links: [],
      idempotencyKey: `application:${applicationId}:package:${packageId}:package_ready`,
      occurredAt: new Date(),
    });

  it("gives the newest round's stored package, whole and as the Gate pinned it", async () => {
    const [c] = await db.insert(schema.candidate).values({ displayName: "Test" }).returning();
    const candidateId = CandidateId.parse(c?.id);
    const fx = await packageFixture(db, candidateId);
    const packageId = randomUUID();
    const filed = await fx.file({ packageId });
    if (!filed.ok) throw new Error(filed.error.kind);
    await openRound(candidateId, fx.applicationId, packageId);
    const read = await readRoundPackage(db, candidateId, fx.applicationId);
    expect([read?.kind, read?.package.packageId, read?.package.applicationId]).toEqual([
      "deterministic",
      packageId,
      fx.applicationId,
    ]);
  });

  it("gives nothing for another candidate's application or before any round", async () => {
    const [c] = await db.insert(schema.candidate).values({ displayName: "Test" }).returning();
    const candidateId = CandidateId.parse(c?.id);
    const fx = await packageFixture(db, candidateId);
    const packageId = randomUUID();
    const filed = await fx.file({ packageId });
    if (!filed.ok) throw new Error(filed.error.kind);
    const before = await readRoundPackage(db, candidateId, fx.applicationId);
    await openRound(candidateId, fx.applicationId, packageId);
    const other = await seedApplication(db, "queued");
    expect([
      before,
      await readRoundPackage(db, CandidateId.parse(other.candidateId), fx.applicationId),
    ]).toEqual([null, null]);
  });

  it("gives a general filler round's package as generic, whole and as stored", async () => {
    const [c] = await db.insert(schema.candidate).values({ displayName: "Test" }).returning();
    const candidateId = CandidateId.parse(c?.id);
    const fx = await packageFixture(db, candidateId);
    const packageId = randomUUID();
    const applyUrl = "https://careers.example.com/jobs/42/apply";
    const pkg: GenericApplicationPackage = {
      packageId,
      applicationId: fx.applicationId,
      ats: "generic",
      applyUrl,
      contact: { firstName: "Ada", lastName: "Example", email: "ada@example.com", phone: null },
      resume: { fileName: "Ada-Example-resume.pdf", sha256: "a".repeat(64) },
      firstPage: {
        page: {
          actionHost: "careers.example.com",
          method: "post",
          fields: [
            {
              locator: "cv",
              kind: "file",
              required: true,
              label: "Resume",
              options: [],
              maxLength: null,
            },
          ],
        },
        fields: [
          {
            locator: "cv",
            key: { source: "file", file: "resume" },
            optionIndex: null,
            value: "Ada-Example-resume.pdf",
          },
        ],
      },
      laterPageValues: [],
    };
    const parsed = parseGenericPackage(pkg);
    if (!parsed.ok) throw new Error("fixture: generic package doesn't parse");
    const sha = genericPackageSha256(parsed.value);
    const request = await requestApproval(db, {
      candidateId,
      kind: "application_package",
      subject: `application_package:${randomUUID()}`,
      contentSha256: sha,
      facts: null,
      actor: "system",
      idempotencyKey: randomUUID(),
    });
    if (!request.ok) throw new Error(request.error.kind);
    await db.insert(genericApplicationPackage).values({
      candidateId,
      requestId: request.value.requestId,
      applicationId: fx.applicationId,
      contentSha256: sha,
      package: parsed.value,
    });
    await openRound(candidateId, fx.applicationId, packageId);
    const read = await readRoundPackage(db, candidateId, fx.applicationId);
    expect([
      read?.kind,
      read && genericPackageSha256(read.package as GenericApplicationPackage),
    ]).toEqual(["generic", sha]);
  });

  it("gives nothing when the stored generic package doesn't hash to what its row pins", async () => {
    const [c] = await db.insert(schema.candidate).values({ displayName: "Test" }).returning();
    const candidateId = CandidateId.parse(c?.id);
    const fx = await packageFixture(db, candidateId);
    const packageId = randomUUID();
    const sha = "b".repeat(64);
    const request = await requestApproval(db, {
      candidateId,
      kind: "application_package",
      subject: `application_package:${randomUUID()}`,
      contentSha256: sha,
      facts: null,
      actor: "system",
      idempotencyKey: randomUUID(),
    });
    if (!request.ok) throw new Error(request.error.kind);
    await db.insert(genericApplicationPackage).values({
      candidateId,
      requestId: request.value.requestId,
      applicationId: fx.applicationId,
      contentSha256: sha,
      package: { ats: "generic", packageId } as unknown as GenericApplicationPackage,
    });
    await openRound(candidateId, fx.applicationId, packageId);
    expect([
      (await readPipelineState(db, candidateId, fx.applicationId))?.packageKind,
      await readRoundPackage(db, candidateId, fx.applicationId),
    ]).toEqual(["generic", null]);
  });
});
