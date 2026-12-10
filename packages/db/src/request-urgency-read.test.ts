import { randomUUID } from "node:crypto";
import { CandidateId, type GenericApplicationPackage, type ReplyPackage } from "@northstar/domain";
import { desc, eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { requestApproval } from "./approval-write.js";
import type { Db } from "./db.js";
import { fitScore } from "./fit-schema.js";
import { genericApplicationPackage } from "./generic-package-schema.js";
import { proposeInterviewPrep } from "./interview-prep-write.js";
import { decideInterview, recordInterviewDetection } from "./interview-write.js";
import { recordMailLink } from "./mail-link-write.js";
import { requestPrepPlanApproval } from "./prep-plan-write.js";
import { fileReplyDraft } from "./reply-write.js";
import { readRequestUrgency } from "./request-urgency-read.js";
import { job } from "./schema.js";
import { packageFixture } from "./test/package-fixture.js";
import {
  createTestDb,
  pauseBuiltInKindRules,
  seedApplication,
  setGateClock,
} from "./test/pglite.js";

// The stored times To approve orders its cards by (NS-421), each kind filed through its own write
// path. Synthetic companies, mail and invented ids only.

let db: Db;
let close: () => Promise<void>;
let candidateId: CandidateId;
let applicationId: string;
let seededJobId: string;

beforeEach(async () => {
  ({ db, close } = await createTestDb());
  const seeded = await seedApplication(db, "submitted");
  candidateId = CandidateId.parse(seeded.candidateId);
  await pauseBuiltInKindRules(db, candidateId);
  applicationId = seeded.applicationId;
  seededJobId = seeded.jobId;
  await setGateClock(db, new Date("2026-11-28T06:00:00.000Z"));
});
afterEach(() => close());

const RECEIVED = new Date("2026-11-28T03:00:00.000Z");
const STARTS = new Date("2026-12-01T15:00:00.000Z");

async function filedReply(): Promise<string> {
  const r: ReplyPackage = {
    gmailMessageId: "18c3f0a2b4d60001",
    threadId: "18c3f0a2b4d60001aa",
    envelope: {
      to: "jo@acme.example",
      subject: "Re: Your application",
      inReplyTo: "<m2@acme.example>",
      references: ["<m1@acme.example>", "<m2@acme.example>"],
    },
    replyToOtherDomain: false,
    body: "Hi Jo, thank you for reaching out.",
    cites: [],
    followUps: [],
  };
  await recordMailLink(db, {
    candidateId,
    message: { id: r.gmailMessageId, threadId: r.threadId, receivedAt: RECEIVED },
    decision: { kind: "linked", applicationId, step: "tag", senderVerified: true },
  });
  const filed = await fileReplyDraft(db, { candidateId, reply: r });
  if (!filed.ok) throw new Error(filed.error.kind);
  return filed.value.requestId;
}

async function filedPlan(): Promise<string> {
  const stored = await recordInterviewDetection(db, {
    candidateId,
    detection: {
      applicationId,
      calendarEventId: "evt00000001",
      format: "technical",
      start: STARTS,
      end: new Date("2026-12-01T16:00:00Z"),
      interviewerCount: 1,
    },
  });
  if (!stored.ok) throw new Error(stored.error.kind);
  const detectionId = stored.value.detectionId;
  const decided = await decideInterview(db, { candidateId, detectionId, decision: "confirmed" });
  if (!decided.ok) throw new Error(decided.error.kind);
  const proposed = await proposeInterviewPrep(db, {
    candidateId,
    detectionId,
    request: {
      busy: [],
      workingHours: { start: 540, end: 1020 },
      timeZone: "UTC",
      now: new Date("2026-11-27T12:00:00Z"),
    },
  });
  if (!proposed.ok) throw new Error(proposed.error.kind);
  const filed = await requestPrepPlanApproval(db, {
    candidateId,
    proposalId: proposed.value.proposal.proposalId,
  });
  if (!filed.ok) throw new Error(filed.error.kind);
  return filed.value.requestId;
}

describe("readRequestUrgency (NS-421)", () => {
  it("gives a prep plan its interview's start", async () => {
    const id = await filedPlan();
    expect((await readRequestUrgency(db, candidateId, [id])).get(id)).toEqual({
      kind: "interview",
      at: STARTS,
    });
  });

  it("gives a reply the time the company's email arrived", async () => {
    const id = await filedReply();
    expect((await readRequestUrgency(db, candidateId, [id])).get(id)).toEqual({
      kind: "company_wrote",
      at: RECEIVED,
    });
  });

  it("gives an application package its job's posting time and newest fit score", async () => {
    const posted = new Date("2026-11-28T01:00:00.000Z");
    const fixture = await packageFixture(db, candidateId);
    const filed = await fixture.file({});
    if (!filed.ok) throw new Error(filed.error.kind);
    await db.update(job).set({ postedAt: posted }).where(eq(job.id, fixture.jobId));
    const got = (await readRequestUrgency(db, candidateId, [filed.value.requestId])).get(
      filed.value.requestId,
    );
    expect(got?.kind).toBe("posting");
    expect(got?.at).toEqual(posted);
    expect(got?.kind === "posting" && (got.fit === null || typeof got.fit === "number")).toBe(true);
  });

  it("falls back to when the job was first seen when it has no posting date", async () => {
    const fixture = await packageFixture(db, candidateId);
    const filed = await fixture.file({});
    if (!filed.ok) throw new Error(filed.error.kind);
    await db.update(job).set({ postedAt: null }).where(eq(job.id, fixture.jobId));
    const [row] = await db
      .select({ seen: job.firstSeenAt })
      .from(job)
      .where(eq(job.id, fixture.jobId));
    const got = (await readRequestUrgency(db, candidateId, [filed.value.requestId])).get(
      filed.value.requestId,
    );
    expect(got?.at).toEqual(row?.seen);
  });

  it("takes the job's newest fit score by when it was scored", async () => {
    const fixture = await packageFixture(db, candidateId);
    const filed = await fixture.file({});
    if (!filed.ok) throw new Error(filed.error.kind);
    const [first] = await db
      .select()
      .from(fitScore)
      .where(eq(fitScore.jobId, fixture.jobId))
      .orderBy(desc(fitScore.scoredAt))
      .limit(1);
    if (!first) throw new Error("no score");
    const { id: _id, ...rest } = first;
    await db.insert(fitScore).values([
      { ...rest, jobFingerprint: "1".repeat(64), score: 12, scoredAt: new Date("2020-01-01Z") },
      { ...rest, jobFingerprint: "2".repeat(64), score: 77, scoredAt: new Date("2030-01-01Z") },
    ]);
    const got = (await readRequestUrgency(db, candidateId, [filed.value.requestId])).get(
      filed.value.requestId,
    );
    expect(got?.kind === "posting" ? got.fit : "none").toBe(77);
  });

  it("gives a general filler package its job's posting time too", async () => {
    const posted = new Date("2026-11-28T02:00:00.000Z");
    const sha = "c".repeat(64);
    const filed = await requestApproval(db, {
      candidateId,
      kind: "application_package",
      subject: `application_package:${randomUUID()}`,
      contentSha256: sha,
      facts: null,
      actor: "system",
      idempotencyKey: randomUUID(),
    });
    if (!filed.ok) throw new Error(filed.error.kind);
    await db.insert(genericApplicationPackage).values({
      candidateId,
      requestId: filed.value.requestId,
      applicationId,
      contentSha256: sha,
      package: { ats: "generic" } as unknown as GenericApplicationPackage,
    });
    await db.update(job).set({ postedAt: posted }).where(eq(job.id, seededJobId));
    const got = (await readRequestUrgency(db, candidateId, [filed.value.requestId])).get(
      filed.value.requestId,
    );
    expect([got?.kind, got?.at]).toEqual(["posting", posted]);
  });

  it("reads nothing for another candidate's or a malformed id", async () => {
    const id = await filedReply();
    const other = await seedApplication(db, "submitted");
    const facts = await readRequestUrgency(db, CandidateId.parse(other.candidateId), [
      id,
      randomUUID(),
      "not-a-uuid",
    ]);
    expect([...facts]).toEqual([]);
  });
});
