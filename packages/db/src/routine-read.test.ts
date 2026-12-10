import { CandidateId, NUDGE_SENTENCES, type ReplyPackage } from "@northstar/domain";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { type AnswerDraftInput, fileAnswerDraft } from "./answer-draft-write.js";
import type { Db } from "./db.js";
import { proposeInterviewPrep } from "./interview-prep-write.js";
import { decideInterview, recordInterviewDetection } from "./interview-write.js";
import { decideQueuedThread } from "./mail-link-decision-write.js";
import { recordMailLink } from "./mail-link-write.js";
import { requestPrepPlanApproval } from "./prep-plan-write.js";
import { approvalNotifyKey, quickItemsPushedToday } from "./push-approval-write.js";
import { pushNotification } from "./push-schema.js";
import { fileReplyDraft } from "./reply-write.js";
import { routineRequests } from "./routine-read.js";
import { packageFixture } from "./test/package-fixture.js";
import {
  createTestDb,
  pauseBuiltInKindRules,
  seedApplication,
  setGateClock,
} from "./test/pglite.js";

// Which waiting requests are routine (NS-353) on PGlite: every kind filed through its own write
// path. Synthetic companies, mail and invented ids only.

let db: Db;
let close: () => Promise<void>;
let candidateId: CandidateId;
let applicationId: string;
let messages = 0;

beforeEach(async () => {
  ({ db, close } = await createTestDb());
  const seeded = await seedApplication(db, "submitted");
  candidateId = CandidateId.parse(seeded.candidateId);
  await pauseBuiltInKindRules(db, candidateId);
  applicationId = seeded.applicationId;
  await setGateClock(db, new Date("2026-11-28T06:00:00.000Z"));
});
afterEach(() => close());

function reply(over: Partial<ReplyPackage> = {}): ReplyPackage {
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
    ...over,
  };
}

const NUDGE = `Hi Jo, ${NUDGE_SENTENCES.applied} Thank you.`;

// A reply filed for a message, and the message's link: by a step, or by Paul's own choice.
async function filedReply(
  link: "step" | "paul" | "none",
  over: Partial<ReplyPackage> = {},
): Promise<string> {
  const r = reply(over);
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

async function filedAnswer(
  owner = candidateId,
  application = applicationId,
  over: Partial<AnswerDraftInput> = {},
): Promise<string> {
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
    ...over,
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

describe("routineRequests (NS-353)", () => {
  it("marks an answer, a prep plan and a follow-up nudge as routine, in the caller's order", async () => {
    const answer = await filedAnswer();
    const plan = await filedPlan();
    const nudge = await filedReply("step", { body: NUDGE });
    expect(await routineRequests(db, candidateId, [nudge, plan, answer])).toEqual([
      nudge,
      plan,
      answer,
    ]);
  });

  it("leaves an answer to one application's own question one by one", async () => {
    const own = await filedAnswer(candidateId, applicationId, {
      answerId: "00000000-0000-4000-8000-000000000002",
      canonicalId: "field-0123456789abcdef",
      kind: "this_application",
      question: "Describe a submarine you have repaired.",
    });
    expect(await routineRequests(db, candidateId, [own])).toEqual([]);
  });

  it("leaves an application package one by one", async () => {
    const fixture = await packageFixture(db, candidateId);
    const filed = await fixture.file({});
    if (!filed.ok) throw new Error(filed.error.kind);
    expect(await routineRequests(db, candidateId, [filed.value.requestId])).toEqual([]);
  });

  it("leaves a reply one by one unless it is exactly a nudge citing and asking nothing", async () => {
    const plain = await filedReply("step");
    const extra = await filedReply("step", { body: `${NUDGE} Best wishes.` });
    const cited = await filedReply("step", { body: NUDGE, cites: ["atom-1"] });
    const asks = await filedReply("step", { body: NUDGE, followUps: ["Which team is it?"] });
    const elsewhere = await filedReply("step", { body: NUDGE, replyToOtherDomain: true });
    expect(await routineRequests(db, candidateId, [plain, extra, cited, asks, elsewhere])).toEqual(
      [],
    );
  });

  it("never marks another candidate's requests", async () => {
    const answer = await filedAnswer();
    const nudge = await filedReply("step", { body: NUDGE });
    const other = CandidateId.parse((await seedApplication(db, "submitted")).candidateId);
    await pauseBuiltInKindRules(db, other);
    expect(await routineRequests(db, other, [answer, nudge])).toEqual([]);
  });

  it("reads nothing for no ids", async () => {
    expect(await routineRequests(db, candidateId, [])).toEqual([]);
  });
});

describe("quickItemsPushedToday (NS-353)", () => {
  const claim = (requestId: string, createdAt?: Date) =>
    db.insert(pushNotification).values({
      candidateId,
      itemKey: approvalNotifyKey(requestId),
      ...(createdAt ? { createdAt } : {}),
    });

  it("is true once a routine request was claimed today, and false before", async () => {
    const answer = await filedAnswer();
    const before = await quickItemsPushedToday(db, candidateId);
    await claim(answer);
    expect([before, await quickItemsPushedToday(db, candidateId)]).toEqual([false, true]);
  });

  it("ignores yesterday's claims and today's claims on requests that aren't routine", async () => {
    const answer = await filedAnswer();
    const plain = await filedReply("step");
    await claim(answer, new Date(Date.now() - 36 * 60 * 60 * 1000));
    await claim(plain);
    expect(await quickItemsPushedToday(db, candidateId)).toBe(false);
  });
});
