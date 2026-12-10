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
import { approvalDecision, approvalRequest } from "./approval-schema.js";
import { policyApprovalsToday, setApprovalPolicies } from "./approval-write.js";
import { setCompanyDomain } from "./company-domain-write.js";
import type { Db } from "./db.js";
import { proposeInterviewPrep } from "./interview-prep-write.js";
import { decideInterview, recordInterviewDetection } from "./interview-write.js";
import { recordMailLink } from "./mail-link-write.js";
import { requestPrepPlanApproval } from "./prep-plan-write.js";
import { fileReplyDraft } from "./reply-write.js";
import {
  createTestDb,
  pauseBuiltInKindRules,
  seedApplication,
  setGateClock,
  sqlState,
} from "./test/pglite.js";

// Paul's rules for prep plans, drafted answers and follow-up nudges (NS-352, ADR-0043) on PGlite:
// each kind is approved by its rule only when the Gate found it eligible from storage. Synthetic
// data only.

const CHECK_VIOLATION = "23514";
const T0 = new Date("2026-11-27T06:00:00.000Z");
const PREP: PolicyRule = { name: "Prep plans", kind: "prep_plan" };
const NUDGES: PolicyRule = { name: "Nudges", kind: "follow_up_nudge" };

let db: Db;
let close: () => Promise<void>;
let candidateId: CandidateId;
let applicationId: string;
let companyId: string;

beforeEach(async () => {
  ({ db, close } = await createTestDb());
  const seeded = await seedApplication(db, "submitted");
  candidateId = CandidateId.parse(seeded.candidateId);
  applicationId = seeded.applicationId;
  companyId = seeded.companyId;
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

async function prepPlanRequest(calendarEventId = "a1b2c3d4e5f6g7h8"): Promise<string> {
  const stored = await recordInterviewDetection(db, {
    candidateId,
    detection: {
      applicationId,
      calendarEventId,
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

// A second interview on another calendar event, planned and filed the same way.
async function secondPrepPlanRequest(): Promise<string> {
  return prepPlanRequest("b1c2d3e4f5g6h7i8");
}

describe("prep plans", () => {
  it("are approved by Paul's prep plan rule", async () => {
    await rules([PREP]);
    expect(await byPolicy(await prepPlanRequest())).toBe(true);
  });

  // Since NS-408 (ADR-0053) a prep plan with no rule of Paul's takes its built-in rule unless he
  // paused it (builtin-kind-rules.test.ts); with it paused, his other rules still don't take it.
  it("wait for Paul with no prep plan rule and its built-in rule paused, even with the other rules set", async () => {
    await rules([NUDGES]);
    await pauseBuiltInKindRules(db, candidateId);
    expect(await byPolicy(await prepPlanRequest())).toBe(false);
  });
});

// --- Follow-up nudges ---

const MESSAGE = "18c3f0a2b4d6e8f0";

// The company's own mail domain, as Paul enters it (`jobs domains`).
async function companyDomain(action: "add" | "remove" = "add"): Promise<void> {
  const set = await setCompanyDomain(db, {
    candidateId,
    companyId,
    domain: "acme.example",
    action,
  });
  if (!set.ok) throw new Error(set.error.kind);
}

async function link(verifiedBy: "company" | "ats" | null): Promise<void> {
  await companyDomain();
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

  it("wait for Paul when the recipient isn't on one of the company's own domains", async () => {
    await link("company");
    await rules([NUDGES]);
    const elsewhere = nudge({
      envelope: { ...nudge().envelope, to: "someone@elsewhere.example" },
    });
    expect(await byPolicy(await fileReply(elsewhere))).toBe(false);
  });

  it("wait for Paul once Paul removed the company's domain", async () => {
    await link("company");
    await companyDomain("remove");
    await rules([NUDGES]);
    expect(await byPolicy(await fileReply(nudge()))).toBe(false);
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

describe("a reached daily limit", () => {
  it("keeps that kind's next request waiting and doesn't count other kinds", async () => {
    await link("company");
    await rules([NUDGES, { ...PREP, maxPerDay: 1 }]);
    // A nudge approved first doesn't use up the prep plan rule's one a day.
    await fileReply(nudge());
    const first = await prepPlanRequest();
    const second = await secondPrepPlanRequest();
    expect([await byPolicy(first), await byPolicy(second)]).toEqual([true, false]);
  });
});

describe("the decision trigger", () => {
  async function requestOf(kind: string, actor = "system"): Promise<string> {
    const [row] = await db
      .insert(approvalRequest)
      .values({
        candidateId,
        kind,
        // One subject per kind and actor: an open request's subject can't be requested again.
        subject: `${kind}:00000000-0000-4000-8000-0000000000${actor === "user" ? "dd" : "cc"}`,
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

  it("refuses a policy decision on any answer, drafted or typed", async () => {
    expect([
      await policyDecision(await requestOf("answer")),
      await policyDecision(await requestOf("answer", "user")),
    ]).toEqual([CHECK_VIOLATION, CHECK_VIOLATION]);
  });

  it("allows one on a prep plan", async () => {
    expect(await policyDecision(await requestOf("prep_plan"))).toBe(null);
  });
});

describe("the database's nudge check (ADR-0043 item 4)", () => {
  // The pattern the commit-time trigger holds a policy-approved reply to, read from the migration
  // that last defined it (0158 since NS-408, which kept 0132's nudge pattern).
  function migrationPattern(): string {
    const text = readFileSync(
      fileURLToPath(new URL("../migrations/0158_builtin_kind_rules.sql", import.meta.url)),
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
