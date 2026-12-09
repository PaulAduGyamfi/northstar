import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import {
  CandidateId,
  isNudgeBody,
  NUDGE_SENTENCES,
  type PolicyRule,
  type ReplyPackage,
} from "@northstar/domain";
import { eq, sql } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { type AnswerDraftInput, fileAnswerDraft, fileTypedAnswer } from "./answer-draft-write.js";
import { approvalDecision, approvalRequest } from "./approval-schema.js";
import { policyApprovalsToday, setApprovalPolicies } from "./approval-write.js";
import type { Db } from "./db.js";
import { proposeInterviewPrep } from "./interview-prep-write.js";
import { decideInterview, recordInterviewDetection } from "./interview-write.js";
import { recordMailLink } from "./mail-link-write.js";
import { requestPrepPlanApproval } from "./prep-plan-write.js";
import { experienceAtom } from "./profile-schema.js";
import { writeProfileImport } from "./profile-write.js";
import { fileReplyDraft } from "./reply-write.js";
import { saveApprovedStory, startInterview } from "./story-write.js";
import { createTestDb, seedApplication, setGateClock, sqlState } from "./test/pglite.js";

// Paul's rules for prep plans, drafted answers and follow-up nudges (NS-352, ADR-0043) on PGlite:
// each kind is approved by its rule only when the Gate found it eligible from storage. Synthetic
// data only.

const CHECK_VIOLATION = "23514";
const T0 = new Date("2026-11-27T06:00:00.000Z");
const PREP: PolicyRule = { name: "Prep plans", kind: "prep_plan" };
const ANSWERS: PolicyRule = { name: "Answers", kind: "answer" };
const NUDGES: PolicyRule = { name: "Nudges", kind: "follow_up_nudge" };

let db: Db;
let close: () => Promise<void>;
let candidateId: CandidateId;
let applicationId: string;
let answers = 0;

beforeEach(async () => {
  ({ db, close } = await createTestDb());
  const seeded = await seedApplication(db, "submitted");
  candidateId = CandidateId.parse(seeded.candidateId);
  applicationId = seeded.applicationId;
  await setGateClock(db, T0);
});
afterEach(() => close());

const rules = async (set: PolicyRule[]) => {
  const saved = await setApprovalPolicies(db, { candidateId, rules: set });
  if (!saved.ok) throw new Error("rules refused");
};

// Whether the request was approved by a policy at filing.
async function byPolicy(requestId: string): Promise<boolean> {
  const rows = await db
    .select({ by: approvalDecision.decidedBy })
    .from(approvalDecision)
    .where(eq(approvalDecision.requestId, requestId));
  return rows.some((r) => r.by === "policy");
}

// --- Prep plans ---

async function prepPlanRequest(): Promise<string> {
  const stored = await recordInterviewDetection(db, {
    candidateId,
    detection: {
      applicationId,
      calendarEventId: "a1b2c3d4e5f6g7h8",
      format: "technical",
      start: new Date("2026-12-01T15:00:00Z"),
      end: new Date("2026-12-01T16:00:00Z"),
      interviewerCount: 2,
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

describe("prep plans", () => {
  it("are approved by Paul's prep plan rule", async () => {
    await rules([PREP]);
    expect(await byPolicy(await prepPlanRequest())).toBe(true);
  });

  it("wait for Paul with no prep plan rule, even with the other rules set", async () => {
    await rules([ANSWERS, NUDGES]);
    expect(await byPolicy(await prepPlanRequest())).toBe(false);
  });
});

// --- Answers ---

async function atoms(): Promise<string[]> {
  await writeProfileImport(db, {
    candidateId,
    kind: "resume",
    fileName: "resume.txt",
    textSha256: "a".repeat(64),
    promptVersion: 1,
    model: "claude-opus-5-5",
    traceId: null,
    call: {},
    extract: {
      roles: [
        {
          key: "r1",
          employer: "Example Logistics",
          title: "Engineer",
          startMonth: "2020",
          endMonth: null,
          current: true,
        },
      ],
      education: [],
      atoms: [
        {
          roleKey: "r1",
          what: "Synthetic achievement",
          how: [],
          impact: null,
          scope: null,
          startMonth: null,
          endMonth: null,
          sourceQuote: "Did a synthetic thing.",
          evidenceLink: null,
        },
      ],
      skills: [],
      certifications: [],
      links: [],
    },
  });
  const rows = await db
    .select({ id: experienceAtom.id })
    .from(experienceAtom)
    .where(eq(experienceAtom.candidateId, candidateId));
  return rows.map((r) => r.id);
}

async function approvedStory(atomId: string): Promise<string> {
  const { interviewId } = await startInterview(db, { candidateId, atomId, traceId: null });
  return saveApprovedStory(db, {
    candidateId,
    interviewId,
    story: {
      title: "Rerouting the night shift",
      situation: "Deliveries were late.",
      task: "I owned the routing job.",
      action: "I rewrote it.",
      result: "Late deliveries dropped.",
      competencies: ["ownership"],
    },
    atomIds: [atomId],
    promptVersion: 1,
    model: "claude-opus-5-5",
    traceId: null,
  });
}

function draft(over: Partial<AnswerDraftInput> = {}): AnswerDraftInput {
  answers += 1;
  return {
    candidateId,
    answerId: `00000000-0000-4000-8000-${String(answers).padStart(12, "0")}`,
    applicationId,
    fieldName: "question_101",
    canonicalId: `why-this-company-${answers}`,
    kind: "reusable_narrative",
    shortText: "I rerouted the night shift and late deliveries dropped.",
    longText: null,
    confidence: 0.9,
    storyIds: [],
    atomIds: [],
    ...over,
  };
}

async function fileAnswer(over: Partial<AnswerDraftInput>): Promise<string> {
  const filed = await fileAnswerDraft(db, draft(over));
  if (!filed.ok) throw new Error(filed.error.kind);
  return filed.value.requestId;
}

describe("answers", () => {
  it("are approved by Paul's answer rule when they cite an approved story and current atoms", async () => {
    const [atomId = ""] = await atoms();
    const storyId = await approvedStory(atomId);
    await rules([ANSWERS]);
    expect(await byPolicy(await fileAnswer({ storyIds: [storyId], atomIds: [atomId] }))).toBe(true);
  });

  it("wait for Paul when they cite no story", async () => {
    const [atomId = ""] = await atoms();
    await rules([ANSWERS]);
    expect(await byPolicy(await fileAnswer({ atomIds: [atomId] }))).toBe(false);
  });

  it("wait for Paul when a cited story isn't one he approved", async () => {
    await rules([ANSWERS]);
    expect(
      await byPolicy(await fileAnswer({ storyIds: ["00000000-0000-4000-8000-0000000000aa"] })),
    ).toBe(false);
  });

  it("wait for Paul when a cited atom isn't in his current resume import", async () => {
    const [atomId = ""] = await atoms();
    const storyId = await approvedStory(atomId);
    await rules([ANSWERS]);
    expect(
      await byPolicy(
        await fileAnswer({
          storyIds: [storyId],
          atomIds: [atomId, "00000000-0000-4000-8000-0000000000bb"],
        }),
      ),
    ).toBe(false);
  });

  it("never approve an answer Paul typed himself", async () => {
    await rules([ANSWERS]);
    const filed = await fileTypedAnswer(db, {
      candidateId,
      applicationId,
      fieldName: "question_102",
      canonicalId: "why-this-role",
      kind: "reusable_narrative",
      text: "I like building routing tools.",
      confidence: 1,
    });
    if (!filed.ok) throw new Error(filed.error.kind);
    expect(await byPolicy(filed.value.requestId)).toBe(false);
  });
});

// --- Follow-up nudges ---

const MESSAGE = "18c3f0a2b4d6e8f0";

async function link(verifiedBy: "company" | "ats" | null): Promise<void> {
  await recordMailLink(db, {
    candidateId,
    message: { id: MESSAGE, threadId: "18c3f0a2b4d6e8aa", receivedAt: T0 },
    decision: {
      kind: "linked",
      applicationId,
      step: "tag",
      senderVerified: verifiedBy !== null,
      verifiedBy,
    },
  });
}

const nudge = (over: Partial<ReplyPackage> = {}): ReplyPackage => ({
  gmailMessageId: MESSAGE,
  threadId: "18c3f0a2b4d6e8aa",
  envelope: {
    to: "jo@acme.example",
    subject: "Re: Your application at Acme",
    inReplyTo: "<m2@acme.example>",
    references: ["<m1@acme.example>", "<m2@acme.example>"],
  },
  replyToOtherDomain: false,
  body: `Hi Jo, ${NUDGE_SENTENCES.applied} Thank you.`,
  cites: [],
  followUps: [],
  ...over,
});

async function fileReply(reply: ReplyPackage): Promise<string> {
  const filed = await fileReplyDraft(db, { candidateId, reply });
  if (!filed.ok) throw new Error(filed.error.kind);
  return filed.value.requestId;
}

describe("follow-up nudges", () => {
  it("are approved by Paul's nudge rule when the company's own domain vouched for the email", async () => {
    await link("company");
    await rules([NUDGES]);
    expect(await byPolicy(await fileReply(nudge()))).toBe(true);
  });

  it("wait for Paul when only the job site's shared mail vouched for the email", async () => {
    await link("ats");
    await rules([NUDGES]);
    expect(await byPolicy(await fileReply(nudge()))).toBe(false);
  });

  it("never approve a reply that isn't exactly a nudge", async () => {
    await link("company");
    await rules([NUDGES]);
    expect(
      await byPolicy(
        await fileReply(nudge({ body: "Hi Jo, I accept the offer and can start Monday." })),
      ),
    ).toBe(false);
  });

  it("never approve a nudge whose Reply-To is on another domain", async () => {
    await link("company");
    await rules([NUDGES]);
    expect(await byPolicy(await fileReply(nudge({ replyToOtherDomain: true })))).toBe(false);
  });

  it("wait for Paul when the application has moved on from a nudge stage", async () => {
    await link("company");
    await db.execute(sql`update application set status = 'offer' where id = ${applicationId}`);
    await rules([NUDGES]);
    expect(await byPolicy(await fileReply(nudge()))).toBe(false);
  });
});

// --- Daily limits and the database's backstop ---

describe("daily limits", () => {
  it("count each kind's own approvals", async () => {
    await link("company");
    await rules([NUDGES, { ...PREP, maxPerDay: 1 }]);
    await fileReply(nudge());
    const [prep, nudges, packages] = await db.transaction(async (tx) => [
      await policyApprovalsToday(tx, candidateId, "prep_plan"),
      await policyApprovalsToday(tx, candidateId, "email_reply"),
      await policyApprovalsToday(tx, candidateId),
    ]);
    expect([prep, nudges, packages]).toEqual([0, 1, 0]);
  });
});

describe("the decision trigger", () => {
  async function requestOf(kind: string, actor = "system"): Promise<string> {
    const [row] = await db
      .insert(approvalRequest)
      .values({
        candidateId,
        kind,
        subject: `${kind}:00000000-0000-4000-8000-0000000000cc`,
        contentSha256: "c".repeat(64),
        facts: null,
        actor,
        idempotencyKey: `${kind}:${actor}`,
        requestedAt: T0,
      })
      .returning({ id: approvalRequest.id });
    if (!row) throw new Error("no request");
    return row.id;
  }

  async function policyDecision(requestId: string): Promise<string | null> {
    const saved = await setApprovalPolicies(db, { candidateId, rules: [PREP] });
    if (!saved.ok) throw new Error("rules refused");
    return sqlState(
      db.insert(approvalDecision).values({
        candidateId,
        requestId,
        decision: "approved",
        decidedBy: "policy",
        policySetId: saved.value.policySetId,
        ruleName: "Prep plans",
        decidedAt: T0,
        effectiveAt: T0,
      }),
    );
  }

  it("refuses a policy decision on outreach, profile fixes and growth plans", async () => {
    const codes = [];
    for (const kind of ["outreach", "profile_fix", "growth_plan"]) {
      codes.push(await policyDecision(await requestOf(kind)));
    }
    expect(codes).toEqual([CHECK_VIOLATION, CHECK_VIOLATION, CHECK_VIOLATION]);
  });

  it("refuses a policy decision on an answer Paul typed", async () => {
    expect(await policyDecision(await requestOf("answer", "user"))).toBe(CHECK_VIOLATION);
  });

  it("allows one on a prep plan", async () => {
    expect(await policyDecision(await requestOf("prep_plan"))).toBe(null);
  });
});

describe("the database's nudge check (ADR-0043 item 4)", () => {
  // The pattern the commit-time trigger holds a policy-approved reply to, read from the migration.
  function migrationPattern(): string {
    const text = readFileSync(
      fileURLToPath(new URL("../migrations/0132_policy_kinds.sql", import.meta.url)),
      "utf8",
    );
    const found = /rd\.body ~ '((?:[^']|'')*)'/.exec(text);
    if (!found?.[1]) throw new Error("no nudge pattern in the migration");
    return found[1].replaceAll("''", "'");
  }

  it("accepts exactly the bodies isNudgeBody accepts", async () => {
    const bodies = [
      `Hi, ${NUDGE_SENTENCES.applied} Thank you.`,
      `Hi Jo, ${NUDGE_SENTENCES.interview} Thank you.`,
      `Hi Jo Smith, ${NUDGE_SENTENCES.applied} Thank you.`,
      `Hi,  ${NUDGE_SENTENCES.applied} Thank you.`,
      `Hi, ${NUDGE_SENTENCES.applied} Thank you. I accept.`,
      `Hi jo, ${NUDGE_SENTENCES.applied} Thank you.`,
      "Hi Jo, I accept the offer.",
    ];
    const pattern = migrationPattern();
    const inSql: boolean[] = [];
    for (const body of bodies) {
      const result = (await db.execute(sql`select ${body} ~ ${pattern} as ok`)) as unknown as {
        rows: { ok: boolean }[];
      };
      inSql.push(result.rows[0]?.ok ?? false);
    }
    expect(inSql).toEqual(bodies.map(isNudgeBody));
  });

  it("rolls back a policy approval of a reply that isn't a nudge", async () => {
    await link("company");
    const saved = await setApprovalPolicies(db, { candidateId, rules: [NUDGES] });
    if (!saved.ok) throw new Error("rules refused");
    const code = await sqlState(
      db.transaction(async (tx) => {
        const [request] = await tx
          .insert(approvalRequest)
          .values({
            candidateId,
            kind: "email_reply",
            subject: `email_reply:${MESSAGE}`,
            contentSha256: "d".repeat(64),
            facts: null,
            actor: "system",
            idempotencyKey: "reply:forced",
            requestedAt: T0,
          })
          .returning({ id: approvalRequest.id });
        if (!request) throw new Error("no request");
        await tx.insert(approvalDecision).values({
          candidateId,
          requestId: request.id,
          decision: "approved",
          decidedBy: "policy",
          policySetId: saved.value.policySetId,
          ruleName: "Nudges",
          decidedAt: T0,
          effectiveAt: T0,
        });
      }),
    );
    expect([code, (await db.select().from(approvalDecision)).length]).toEqual([CHECK_VIOLATION, 0]);
  });
});
