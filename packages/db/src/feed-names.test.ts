import { randomUUID } from "node:crypto";
import { CandidateId } from "@northstar/domain";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { applySubmission } from "./apply-schema.js";
import { decideApprovals } from "./approval-write.js";
import type { Db } from "./db.js";
import { readFeed, readFeedNames } from "./feed-read.js";
import { domainEvent, job } from "./schema.js";
import { packageFixture } from "./test/package-fixture.js";
import { createTestDb, seedApplication } from "./test/pglite.js";

// The names shown next to feed lines (NS-189), on PGlite. Synthetic jobs only: seedApplication
// makes "Backend Engineer" at "Example Corp".
let db: Db;
let close: () => Promise<void>;
let candidateId: CandidateId;
let jobId: string;
let applicationId: string;

beforeEach(async () => {
  ({ db, close } = await createTestDb());
  const seeded = await seedApplication(db, "queued");
  candidateId = CandidateId.parse(seeded.candidateId);
  jobId = seeded.jobId;
  applicationId = seeded.applicationId;
});

afterEach(async () => {
  await close();
});

const NAMED = { jobTitle: "Backend Engineer", company: "Example Corp" };

describe("readFeedNames", () => {
  it("names a job aggregate with its title and company", async () => {
    const names = await readFeedNames(db, candidateId, [`job:${jobId}`]);
    expect([...names]).toEqual([[`job:${jobId}`, { ...NAMED, jobId }]]);
  });

  it("names an application aggregate through its job", async () => {
    const names = await readFeedNames(db, candidateId, [`application:${applicationId}`]);
    expect([...names]).toEqual([[`application:${applicationId}`, { ...NAMED, jobId }]]);
  });

  it("gives a draft job without a company a null company", async () => {
    const [draft] = await db
      .insert(job)
      .values({
        candidateId,
        companyId: null,
        title: "Data Engineer",
        url: "https://jobs.example.com/draft",
        status: "draft",
        missingFields: ["company"],
      })
      .returning();
    if (!draft) throw new Error("no job");
    const names = await readFeedNames(db, candidateId, [`job:${draft.id}`]);
    expect(names.get(`job:${draft.id}`)).toEqual({
      jobTitle: "Data Engineer",
      company: null,
      jobId: draft.id,
    });
  });

  it("never names another candidate's job or application", async () => {
    const other = await seedApplication(db, "queued");
    const names = await readFeedNames(db, candidateId, [
      `job:${other.jobId}`,
      `application:${other.applicationId}`,
    ]);
    expect(names.size).toBe(0);
  });

  it("skips other aggregate kinds, malformed ids and unknown ids without querying them", async () => {
    const names = await readFeedNames(db, candidateId, [
      `kill_switch:${jobId}`,
      "job:not-a-uuid",
      `job:${jobId}' or '1'='1`,
      `job:${randomUUID()}`,
    ]);
    expect(names.size).toBe(0);
  });
});

describe("readFeedNames for a submission and an approval (NS-318 slice 2a)", () => {
  // A filed package: its request, and the submission its approval allows.
  async function filed() {
    const fixture = await packageFixture(db, candidateId);
    const result = await fixture.file({});
    if (!result.ok) throw new Error(result.error.kind);
    return { fixture, requestId: result.value.requestId };
  }

  it("returns the same display fit for job and application events when requested", async () => {
    const { fixture } = await filed();
    const keys = [`job:${fixture.jobId}`, `application:${fixture.applicationId}`];
    const names = await readFeedNames(db, candidateId, keys, true);
    for (const key of keys) expect(names.get(key)?.fit).toEqual({ score: 92, band: "suggest" });
  });

  it("names an approval request through the application its package is for", async () => {
    const { fixture, requestId } = await filed();
    const names = await readFeedNames(db, candidateId, [`approval:${requestId}`]);
    expect(names.get(`approval:${requestId}`)).toEqual({
      jobTitle: "Backend Engineer",
      company: "Example Corp",
      jobId: fixture.jobId,
    });
  });

  it("names a submission through its application, with the same job as the application's lines", async () => {
    const { fixture, requestId } = await filed();
    const decided = await decideApprovals(db, {
      candidateId,
      requestIds: [requestId],
      decision: "approve",
    });
    const result = decided.ok ? decided.value[0]?.result : undefined;
    if (!result?.ok) throw new Error("not decided");
    const [row] = await db
      .insert(applySubmission)
      .values({
        candidateId,
        applicationId: fixture.applicationId,
        decisionId: result.value.decisionId,
        ats: "greenhouse",
        requisitionKey: "greenhouse:1",
        idempotencyKey: `application:${fixture.applicationId}:submit`,
        status: "in_progress",
        startedAt: new Date(),
      })
      .returning();
    if (!row) throw new Error("no submission");
    const names = await readFeedNames(db, candidateId, [
      `apply_submission:${row.id}`,
      `application:${fixture.applicationId}`,
    ]);
    expect([
      names.get(`apply_submission:${row.id}`)?.jobId,
      names.get(`application:${fixture.applicationId}`)?.jobId,
    ]).toEqual([fixture.jobId, fixture.jobId]);
  });

  it("never names another candidate's request or an unknown one", async () => {
    const { requestId } = await filed();
    const other = await seedApplication(db, "queued");
    const names = await readFeedNames(db, CandidateId.parse(other.candidateId), [
      `approval:${requestId}`,
      `apply_submission:${randomUUID()}`,
    ]);
    expect(names.size).toBe(0);
  });
});

describe("readFeed", () => {
  it("carries each event's aggregate id", async () => {
    await db.insert(domainEvent).values({
      id: randomUUID(),
      candidateId,
      aggregate: `job:${jobId}`,
      type: "job.scored",
      actor: "agent:fit",
      reason: "",
      inputsSummary: "",
      payload: {},
      links: [],
      traceId: null,
      idempotencyKey: randomUUID(),
      occurredAt: new Date(),
    });
    const [item] = await readFeed(db, candidateId, { limit: 1 });
    expect(item?.aggregate).toBe(`job:${jobId}`);
  });
});
