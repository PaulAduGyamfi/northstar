import { randomUUID } from "node:crypto";
import { CandidateId, type GenericApplicationPackage, type ReplyPackage } from "@northstar/domain";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { type AnswerDraftInput, fileAnswerDraft } from "./answer-draft-write.js";
import { requestApproval } from "./approval-write.js";
import type { Db } from "./db.js";
import { genericApplicationPackage } from "./generic-package-schema.js";
import { proposeInterviewPrep } from "./interview-prep-write.js";
import { decideInterview, recordInterviewDetection } from "./interview-write.js";
import { decideQueuedThread } from "./mail-link-decision-write.js";
import { recordMailLink } from "./mail-link-write.js";
import { requestPrepPlanApproval } from "./prep-plan-write.js";
import { readQueueNames } from "./queue-names-read.js";
import { fileReplyDraft } from "./reply-write.js";
import { job } from "./schema.js";
import { packageFixture } from "./test/package-fixture.js";
import {
  createTestDb,
  pauseBuiltInKindRules,
  seedApplication,
  setGateClock,
} from "./test/pglite.js";

// Who each waiting request is for (NS-296 slice 2b) on PGlite: every kind filed through its own
// write path. Synthetic companies, mail and invented ids only.

let db: Db;
let close: () => Promise<void>;
let candidateId: CandidateId;
let applicationId: string;
let jobId: string;
let messages = 0;

beforeEach(async () => {
  ({ db, close } = await createTestDb());
  const seeded = await seedApplication(db, "submitted");
  candidateId = CandidateId.parse(seeded.candidateId);
  await pauseBuiltInKindRules(db, candidateId);
  applicationId = seeded.applicationId;
  jobId = seeded.jobId;
  await setGateClock(db, new Date("2026-11-28T06:00:00.000Z"));
});
afterEach(() => close());

const BACKEND = { jobTitle: "Backend Engineer", company: "Example Corp" };

function reply(): ReplyPackage {
  messages += 1;
  const id = `18c3f0a2b4d6${String(messages).padStart(4, "0")}`;
  return {
    gmailMessageId: id,
    threadId: `${id}aa`,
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
}

// A reply filed for a message, and the message's link: by a step, or by Paul's own choice.
async function filedReply(link: "step" | "paul" | "none"): Promise<string> {
  const r = reply();
  if (link !== "none") {
    await recordMailLink(db, {
      candidateId,
      message: { id: r.gmailMessageId, threadId: r.threadId, receivedAt: new Date() },
      decision:
        link === "step"
          ? { kind: "linked", applicationId, step: "tag", senderVerified: true }
          : { kind: "queued", reason: "no_match" },
    });
  }
  if (link === "paul") {
    const decided = await decideQueuedThread(db, {
      candidateId,
      gmailThreadId: r.threadId,
      decision: { kind: "link", applicationId },
    });
    if (!decided.ok) throw new Error(decided.error.kind);
  }
  const filed = await fileReplyDraft(db, { candidateId, reply: r });
  if (!filed.ok) throw new Error(filed.error.kind);
  return filed.value.requestId;
}

async function filedAnswer(owner = candidateId, application = applicationId): Promise<string> {
  const input: AnswerDraftInput = {
    candidateId: owner,
    answerId: "00000000-0000-4000-8000-000000000001",
    applicationId: application,
    fieldName: "question_101",
    canonicalId: "why-this-company",
    kind: "company_specific",
    shortText: "I led a billing migration and want to do that work here.",
    longText: null,
    confidence: 0.9,
    storyIds: [],
    atomIds: [],
  };
  const filed = await fileAnswerDraft(db, input);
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
      start: new Date("2026-12-01T15:00:00Z"),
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

describe("readQueueNames (NS-296 slice 2b)", () => {
  it("names an application package by its application's job and company", async () => {
    const fixture = await packageFixture(db, candidateId);
    const filed = await fixture.file({});
    if (!filed.ok) throw new Error(filed.error.kind);
    const names = await readQueueNames(db, candidateId, [filed.value.requestId]);
    expect([...names]).toEqual([
      [filed.value.requestId, { ...BACKEND, fit: { score: 92, band: "suggest" } }],
    ]);
  });

  it("names a general filler package by its application's job and company (#794 click-through)", async () => {
    // As requestGenericPackageApproval leaves it: the request, and the package stored behind it.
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
    const names = await readQueueNames(db, candidateId, [filed.value.requestId]);
    expect([...names]).toEqual([[filed.value.requestId, BACKEND]]);
  });

  it("names an answer by the application it was drafted for", async () => {
    await db.update(job).set({ title: "Data Engineer" }).where(eq(job.id, jobId));
    const requestId = await filedAnswer();
    expect(await readQueueNames(db, candidateId, [requestId])).toEqual(
      new Map([[requestId, { jobTitle: "Data Engineer", company: "Example Corp" }]]),
    );
  });

  it("names a reply through its message's link, a step's or Paul's own", async () => {
    const byStep = await filedReply("step");
    const byPaul = await filedReply("paul");
    expect(await readQueueNames(db, candidateId, [byStep, byPaul])).toEqual(
      new Map([
        [byStep, BACKEND],
        [byPaul, BACKEND],
      ]),
    );
  });

  it("never names another candidate's reply, however its message is linked", async () => {
    const byStep = await filedReply("step");
    const byPaul = await filedReply("paul");
    const other = CandidateId.parse((await seedApplication(db, "submitted")).candidateId);
    await pauseBuiltInKindRules(db, other);
    expect((await readQueueNames(db, other, [byStep, byPaul])).size).toBe(0);
  });

  it("leaves out a reply whose message Paul dismissed", async () => {
    const r = reply();
    await recordMailLink(db, {
      candidateId,
      message: { id: r.gmailMessageId, threadId: r.threadId, receivedAt: new Date() },
      decision: { kind: "queued", reason: "no_match" },
    });
    const dismissed = await decideQueuedThread(db, {
      candidateId,
      gmailThreadId: r.threadId,
      decision: { kind: "dismiss" },
    });
    if (!dismissed.ok) throw new Error(dismissed.error.kind);
    const filed = await fileReplyDraft(db, { candidateId, reply: r });
    if (!filed.ok) throw new Error(filed.error.kind);
    expect((await readQueueNames(db, candidateId, [filed.value.requestId])).size).toBe(0);
  });

  it("leaves out a reply whose message belongs to no application", async () => {
    const requestId = await filedReply("none");
    expect((await readQueueNames(db, candidateId, [requestId])).size).toBe(0);
  });

  it("names a prep plan through its interview", async () => {
    const requestId = await filedPlan();
    expect(await readQueueNames(db, candidateId, [requestId])).toEqual(
      new Map([[requestId, BACKEND]]),
    );
  });

  it("never names another candidate's request, and never queries a malformed id", async () => {
    const requestId = await filedAnswer();
    const other = CandidateId.parse((await seedApplication(db, "submitted")).candidateId);
    await pauseBuiltInKindRules(db, other);
    expect([
      (await readQueueNames(db, other, [requestId])).size,
      (await readQueueNames(db, candidateId, ["not-a-uuid", "'; drop table job;--"])).size,
    ]).toEqual([0, 0]);
  });
});
