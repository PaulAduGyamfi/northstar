import { randomUUID } from "node:crypto";
import { ApplicationId, type ApplicationStatus, CandidateId } from "@northstar/domain";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Db } from "./db.js";
import { searchPreference } from "./fit-schema.js";
import { PREFERENCE_DEFAULTS, saveFitScore, savePreferences } from "./fit-write.js";
import { createApplication } from "./origin-write.js";
import { editPackage } from "./package-edit.js";
import { readApplicationHistories } from "./pipeline-read.js";
import { profileSource } from "./profile-schema.js";
import { writeProfileImport } from "./profile-write.js";
import { candidate, domainEvent, job } from "./schema.js";
import { packageFixture } from "./test/package-fixture.js";
import { createTestDb, seedApplication } from "./test/pglite.js";
import { transitionApplication } from "./transition-application.js";

// The pipeline metrics' read (NS-208) on PGlite. Synthetic applications only.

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

const T0 = Date.parse("2026-11-01T00:00:00Z");

// Moves the application along a legal path, one day apart.
async function walk(id: string, path: ApplicationStatus[]): Promise<void> {
  for (const [i, to] of path.slice(1).entries()) {
    const from = path[i] as ApplicationStatus;
    const result = await transitionApplication(db, {
      candidateId,
      applicationId: ApplicationId.parse(id),
      from,
      to,
      actor: "agent:pipeline",
      reason: "",
      inputsSummary: "",
      links: [],
      idempotencyKey: randomUUID(),
      now: new Date(T0 + (i + 1) * 86_400_000),
      ...(to === "submitted" ? { submittedVia: "approved" as const } : {}),
    });
    if (!result.ok) throw new Error(`${from} → ${to}: ${result.error.kind}`);
  }
}

describe("readApplicationHistories", () => {
  it("gives each application's status moves in order, with its source and posting time", async () => {
    await walk(applicationId, [
      "queued",
      "package_ready",
      "awaiting_approval",
      "submitting",
      "submitted",
    ]);
    const [h] = await readApplicationHistories(db, candidateId);
    expect([
      h?.moves.map((m) => m.to),
      h?.moves.at(-1)?.at.toISOString(),
      h?.source,
      h?.fitBand,
      h?.postedAt,
    ]).toEqual([
      ["package_ready", "awaiting_approval", "submitting", "submitted"],
      "2026-11-05T00:00:00.000Z",
      null,
      null,
      null,
    ]);
  });

  it("counts an application Paul sent by hand as applied from its creation, with its posting time", async () => {
    const [j] = await db
      .insert(job)
      .values({
        candidateId,
        title: "Engineer",
        url: "https://jobs.example.com/by-hand",
        // A draft: a ready job needs a company, and this test needs none.
        status: "draft",
        missingFields: ["company"],
        postedAt: new Date("2026-10-30T00:00:00Z"),
      })
      .returning();
    const created = await createApplication(db, {
      candidateId,
      jobId: j?.id ?? "",
      status: "submitted",
      submittedVia: "by_hand",
      startedBy: "outside",
      idempotencyKey: randomUUID(),
    });
    if (!created.ok) throw new Error(created.error.kind);
    const histories = await readApplicationHistories(db, candidateId);
    const byHand = histories.find((h) => h.moves.some((m) => m.to === "submitted"));
    expect([byHand?.moves.map((m) => m.to), byHand?.postedAt?.toISOString()]).toEqual([
      ["submitted"],
      "2026-10-30T00:00:00.000Z",
    ]);
  });

  it("skips an application event without a status", async () => {
    await db.insert(domainEvent).values({
      id: randomUUID(),
      candidateId,
      aggregate: `application:${applicationId}`,
      type: "application.noted",
      actor: "agent:pipeline",
      reason: "",
      inputsSummary: "",
      payload: { note: "count" },
      links: [],
      traceId: null,
      idempotencyKey: randomUUID(),
      occurredAt: new Date(T0),
    });
    const [h] = await readApplicationHistories(db, candidateId);
    expect(h?.moves).toEqual([]);
  });

  it("never reads another candidate's applications or moves", async () => {
    const other = await seedApplication(db, "queued");
    const otherId = CandidateId.parse(other.candidateId);
    expect([
      (await readApplicationHistories(db, candidateId)).length,
      (await readApplicationHistories(db, otherId)).length,
    ]).toEqual([1, 1]);
  });
});

// The band each application had when Paul applied (NS-425), not its job's newest one.
describe("readApplicationHistories: the fit band when Paul applied", () => {
  let jobId: string;
  let sourceId: string;
  let preferenceId: string;
  beforeEach(async () => {
    const [row] = await db.select({ jobId: job.id }).from(job);
    jobId = row?.jobId ?? "";
    await writeProfileImport(db, {
      candidateId,
      fileName: "resume.txt",
      textSha256: "e".repeat(64),
      promptVersion: 1,
      model: "claude-opus-5-5",
      traceId: null,
      call: {},
      extract: { roles: [], education: [], atoms: [], skills: [], certifications: [], links: [] },
    });
    const [source] = await db.select({ id: profileSource.id }).from(profileSource);
    sourceId = source?.id ?? "";
    await savePreferences(db, { candidateId, values: PREFERENCE_DEFAULTS, now: new Date(T0) });
    const [pref] = await db.select({ id: searchPreference.id }).from(searchPreference);
    preferenceId = pref?.id ?? "";
  });

  // A score of the job on day `at` (T0 plus days).
  const score = async (band: "queue" | "suggest" | "skip", at: number) => {
    await saveFitScore(db, {
      candidateId,
      now: new Date(T0 + at * 86_400_000),
      jobId,
      preferenceId,
      preferenceVersion: 1,
      profileSourceId: sourceId,
      jobFingerprint: randomUUID().replaceAll("-", "").padEnd(64, "0"),
      score: band === "queue" ? 90 : band === "suggest" ? 70 : 20,
      band,
      reason: "ok",
      stretch: false,
      components: {},
      evidence: {},
    });
  };
  const sent = () =>
    walk(applicationId, [
      "queued",
      "package_ready",
      "awaiting_approval",
      "submitting",
      "submitted",
    ]);

  it("gives the band of the newest score before the application went out, not a later one", async () => {
    // Sent on day 4; scored queue on day 1 and skip on day 6.
    await score("queue", 1);
    await score("skip", 6);
    await sent();
    const [h] = await readApplicationHistories(db, candidateId);
    expect(h?.fitBand).toBe("queue");
  });

  it("gives the first score after it for an application sent before any score", async () => {
    await score("suggest", 6);
    await score("skip", 7);
    await sent();
    const [h] = await readApplicationHistories(db, candidateId);
    expect(h?.fitBand).toBe("suggest");
  });

  it("gives the newest band for an application not sent yet", async () => {
    await score("queue", 1);
    await score("skip", 6);
    const [h] = await readApplicationHistories(db, candidateId);
    expect(h?.fitBand).toBe("skip");
  });
});

// "Your results" (NS-414): how each application went out and which resume its package sends.
describe("readApplicationHistories: how it went out and which resume", () => {
  it("gives the newest submittedVia an application's events carry", async () => {
    await walk(applicationId, [
      "queued",
      "package_ready",
      "awaiting_approval",
      "submitting",
      "submitted",
    ]);
    const [h] = await readApplicationHistories(db, candidateId);
    expect(h?.submittedVia).toBe("approved");
  });

  it("gives null for an application not sent and with no package", async () => {
    const [h] = await readApplicationHistories(db, candidateId);
    expect([h?.submittedVia, h?.variant]).toEqual([null, null]);
  });
});

describe("readApplicationHistories: resume variant from the stored package", () => {
  let fresh: Db;
  let freshClose: () => Promise<void>;
  let me: CandidateId;
  beforeEach(async () => {
    ({ db: fresh, close: freshClose } = await createTestDb());
    const [c] = await fresh.insert(candidate).values({ displayName: "Test Candidate" }).returning();
    if (!c) throw new Error("no candidate");
    me = CandidateId.parse(c.id);
  });
  afterEach(() => freshClose());

  // The variants of the applications that have a stored package (the fixture may seed others).
  const variants = async () =>
    (await readApplicationHistories(fresh, me)).flatMap((h) => (h.variant ? [h.variant] : []));

  it("reads a plain tailored resume as tailored", async () => {
    const fx = await packageFixture(fresh, me);
    const filed = await fx.file({ packageId: randomUUID() });
    if (!filed.ok) throw new Error(filed.error.kind);
    expect(await variants()).toEqual(["tailored"]);
  });

  it("reads a resume Claude reworded as reworded", async () => {
    const fx = await packageFixture(fresh, me, { reworded: true });
    const filed = await fx.file({ packageId: randomUUID() });
    if (!filed.ok) throw new Error(filed.error.kind);
    expect(await variants()).toEqual(["reworded"]);
  });

  it("reads a package Paul edited as edited, even when its resume was reworded", async () => {
    const fx = await packageFixture(fresh, me, { reworded: true });
    const filed = await fx.file({ fields: { question_1: "I like building search tools." } });
    if (!filed.ok) throw new Error(filed.error.kind);
    const edited = await editPackage(fresh, {
      candidateId: me,
      requestId: filed.value.requestId,
      fields: { question_1: "I like building tools for search." },
    });
    if (!edited.ok) throw new Error(edited.error.kind);
    expect(await variants()).toEqual(["edited"]);
  });
});
