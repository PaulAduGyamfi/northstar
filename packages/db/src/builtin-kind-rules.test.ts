import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import {
  BUILT_IN_KIND_RULES,
  CandidateId,
  isRecruiterReplyBody,
  NUDGE_SENTENCES,
  type PolicyRule,
  RECRUITER_REPLY_SENTENCES,
  type RecruiterGradeLetter,
  type ReplyPackage,
  replySubject,
} from "@northstar/domain";
import { eq, sql } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { approvalDecision, approvalRequest } from "./approval-schema.js";
import { setApprovalPolicies } from "./approval-write.js";
import { setCompanyDomain } from "./company-domain-write.js";
import type { Db } from "./db.js";
import { proposeInterviewPrep } from "./interview-prep-write.js";
import { decideInterview, recordInterviewDetection } from "./interview-write.js";
import { setKillSwitch } from "./kill-switch-write.js";
import { recordMailLink } from "./mail-link-write.js";
import { requestPrepPlanApproval } from "./prep-plan-write.js";
import { recordRecruiterGrade } from "./recruiter-grade-write.js";
import { regradeRecruiterMessage } from "./recruiter-regrade-write.js";
import { readApprovedReplies } from "./reply-approved-read.js";
import { fileReplyDraft } from "./reply-write.js";
import { createTestDb, seedApplication, setGateClock, sqlState } from "./test/pglite.js";

// The built-in rules for fixed-text kinds (NS-408, ADR-0053) on PGlite: prep plans, follow-up
// nudges and recruiter replies are approved by default, each paused by its own switch, with
// Paul's own rule first and the database's checks matching. Synthetic data only.

const CHECK_VIOLATION = "23514";
const T0 = new Date("2026-11-27T06:00:00.000Z");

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
  return saved.value.policySetId;
};

const pause = async (subsystem: string) => {
  const set = await setKillSwitch(db, {
    candidateId,
    subsystem,
    enabled: false,
    actor: "user",
    reason: "Paused in a test",
  });
  if (!set.ok) throw new Error("switch refused");
};

// The policy decision taken at filing, if any: its rule and whether it named a set.
async function decisionOf(
  requestId: string,
): Promise<{ rule: string | null; withSet: boolean } | null> {
  const [row] = await db
    .select({ rule: approvalDecision.ruleName, set: approvalDecision.policySetId })
    .from(approvalDecision)
    .where(eq(approvalDecision.requestId, requestId));
  return row ? { rule: row.rule, withSet: row.set !== null } : null;
}

// --- Prep plans ---

async function prepPlanRequest(n = 0): Promise<string> {
  const stored = await recordInterviewDetection(db, {
    candidateId,
    detection: {
      applicationId,
      calendarEventId: `a1b2c3d4e5f6g7h${n}`,
      format: "technical",
      start: new Date(`2026-12-0${1 + (n % 9)}T15:00:00Z`),
      end: new Date(`2026-12-0${1 + (n % 9)}T16:00:00Z`),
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

describe("prep plans (ADR-0053)", () => {
  it("are approved by the built-in rule when Paul saved none, with no policy set", async () => {
    expect(await decisionOf(await prepPlanRequest())).toEqual({
      rule: "Prep plans by default",
      withSet: false,
    });
  });

  it("are approved by Paul's own rule first", async () => {
    await rules([{ name: "Prep plans", kind: "prep_plan" }]);
    expect(await decisionOf(await prepPlanRequest())).toEqual({
      rule: "Prep plans",
      withSet: true,
    });
  });

  it("wait for Paul while the kind's switch is paused, his own rule included", async () => {
    await rules([{ name: "Prep plans", kind: "prep_plan" }]);
    await pause("agent:auto-prep-plan");
    expect(await decisionOf(await prepPlanRequest())).toBe(null);
  });

  it("wait once Paul's own rule reached its daily limit, never falling back to the built-in", async () => {
    await rules([{ name: "Prep plans", kind: "prep_plan", maxPerDay: 1 }]);
    const first = await prepPlanRequest(1);
    const second = await prepPlanRequest(2);
    expect([await decisionOf(first), await decisionOf(second)]).toEqual([
      { rule: "Prep plans", withSet: true },
      null,
    ]);
  });

  it("wait once the built-in rule's daily limit is reached", async () => {
    const decided = [];
    for (let n = 1; n <= BUILT_IN_KIND_RULES.prep_plan.maxPerDay + 1; n += 1) {
      decided.push((await decisionOf(await prepPlanRequest(n)))?.rule ?? null);
    }
    expect(decided).toEqual([...Array(5).fill("Prep plans by default"), null]);
  });
});

// --- Replies ---

const NUDGE_MESSAGE = "18c3f0a2b4d6e8f0";
const RECRUITER_MESSAGE = "18c3f0a2b4d6e801";
const THREAD = "18c3f0a2b4d6e8aa";

async function nudgeLink(): Promise<void> {
  const set = await setCompanyDomain(db, {
    candidateId,
    companyId,
    domain: "acme.example",
    action: "add",
  });
  if (!set.ok) throw new Error(set.error.kind);
  await recordMailLink(db, {
    candidateId,
    message: { id: NUDGE_MESSAGE, threadId: THREAD, receivedAt: T0 },
    decision: {
      kind: "linked",
      applicationId,
      step: "tag",
      senderVerified: true,
      verifiedBy: "company",
    },
  });
}

// A recruiter email as the mail loop records and grades it.
async function gradedRecruiterMail(grade: RecruiterGradeLetter): Promise<void> {
  await recordMailLink(db, {
    candidateId,
    message: { id: RECRUITER_MESSAGE, threadId: "18c3f0a2b4d6e8bb", receivedAt: T0 },
    decision: { kind: "queued", reason: "no_match" },
  });
  const graded = await recordRecruiterGrade(db, {
    candidateId,
    gmailMessageId: RECRUITER_MESSAGE,
    grade: { grade, points: 4, reasons: ["title:exact"], confidence: "normal" },
  });
  if (!graded.ok) throw new Error(graded.error.kind);
}

const reply = (over: Partial<ReplyPackage> = {}): ReplyPackage => ({
  gmailMessageId: RECRUITER_MESSAGE,
  threadId: "18c3f0a2b4d6e8bb",
  envelope: {
    to: "sam@recruiting.example",
    subject: "Re: A role you may like",
    inReplyTo: "<r1@recruiting.example>",
    references: ["<r1@recruiting.example>"],
  },
  replyToOtherDomain: false,
  body: `Hi Sam, Thank you for reaching out. ${RECRUITER_REPLY_SENTENCES.interested}`,
  cites: [],
  followUps: [],
  ...over,
});

const nudge = (): ReplyPackage => ({
  ...reply(),
  gmailMessageId: NUDGE_MESSAGE,
  threadId: THREAD,
  envelope: { ...reply().envelope, to: "jo@acme.example" },
  body: `Hi Jo, ${NUDGE_SENTENCES.applied} Thank you.`,
});

async function fileReply(r: ReplyPackage): Promise<string> {
  const filed = await fileReplyDraft(db, { candidateId, reply: r });
  if (!filed.ok) throw new Error(filed.error.kind);
  return filed.value.requestId;
}

describe("follow-up nudges (ADR-0053)", () => {
  it("are approved by the built-in rule when Paul saved none", async () => {
    await nudgeLink();
    expect(await decisionOf(await fileReply(nudge()))).toEqual({
      rule: "Follow-ups by default",
      withSet: false,
    });
  });

  it("wait for Paul while the follow-up switch is paused", async () => {
    await nudgeLink();
    await pause("agent:auto-follow-up");
    expect(await decisionOf(await fileReply(nudge()))).toBe(null);
  });
});

describe("recruiter replies (ADR-0053)", () => {
  it("are approved by the built-in rule when the body is the stored letter's sentence", async () => {
    await gradedRecruiterMail("B");
    expect(await decisionOf(await fileReply(reply()))).toEqual({
      rule: "Recruiter replies by default",
      withSet: false,
    });
  });

  it("are approved by Paul's own recruiter reply rule first", async () => {
    await gradedRecruiterMail("A");
    await rules([{ name: "Recruiter replies", kind: "recruiter_reply" }]);
    expect(await decisionOf(await fileReply(reply()))).toEqual({
      rule: "Recruiter replies",
      withSet: true,
    });
  });

  it("wait for Paul when the sentence isn't the one for the stored letter", async () => {
    await gradedRecruiterMail("D");
    expect(await decisionOf(await fileReply(reply()))).toBe(null);
  });

  it("follow Paul's regrade: a D regraded to B takes the interested sentence", async () => {
    await gradedRecruiterMail("D");
    const regraded = await regradeRecruiterMessage(db, {
      candidateId,
      gmailMessageId: RECRUITER_MESSAGE,
      grade: "B",
    });
    if (!regraded.ok) throw new Error(regraded.error.kind);
    expect((await decisionOf(await fileReply(reply())))?.rule).toBe("Recruiter replies by default");
  });

  it("wait for Paul once he regraded the email to F", async () => {
    await gradedRecruiterMail("B");
    const regraded = await regradeRecruiterMessage(db, {
      candidateId,
      gmailMessageId: RECRUITER_MESSAGE,
      grade: "F",
    });
    if (!regraded.ok) throw new Error(regraded.error.kind);
    expect(await decisionOf(await fileReply(reply()))).toBe(null);
  });

  it("wait for Paul when the reply cites something, asks something or goes to another domain", async () => {
    await gradedRecruiterMail("B");
    const asks = reply({ followUps: ["What is the pay range?"] });
    const elsewhere = reply({ replyToOtherDomain: true, gmailMessageId: RECRUITER_MESSAGE });
    expect([
      await decisionOf(await fileReply(asks)),
      // One live reply per message: the second is filed only after the first is withdrawn, so
      // a fresh message stands in for it.
      await decisionOf(await fileReplyFor(elsewhere, "18c3f0a2b4d6e802")),
    ]).toEqual([null, null]);
  });

  it("wait for Paul on an email with no grade", async () => {
    await recordMailLink(db, {
      candidateId,
      message: { id: RECRUITER_MESSAGE, threadId: "18c3f0a2b4d6e8bb", receivedAt: T0 },
      decision: { kind: "queued", reason: "no_match" },
    });
    expect(await decisionOf(await fileReply(reply()))).toBe(null);
  });

  it("wait for Paul while the recruiter reply switch is paused", async () => {
    await gradedRecruiterMail("B");
    await pause("agent:auto-recruiter-reply");
    expect(await decisionOf(await fileReply(reply()))).toBe(null);
  });

  it("never take a nudge rule's approval, and a nudge never takes a recruiter rule's", async () => {
    await gradedRecruiterMail("B");
    await nudgeLink();
    await pause("agent:auto-recruiter-reply");
    await pause("agent:auto-follow-up");
    await rules([]);
    const replyRequest = await fileReply(reply());
    const nudgeRequest = await fileReply(nudge());
    expect([await decisionOf(replyRequest), await decisionOf(nudgeRequest)]).toEqual([null, null]);
  });
});

describe("a regrade after a recruiter reply was approved (ADR-0053)", () => {
  // Past the approval's 2-minute undo window, so the Gmail draft list would take it.
  const later = () => setGateClock(db, new Date(T0.getTime() + 5 * 60 * 1000));

  it("lists the approved reply for Gmail drafts while the letter still fits", async () => {
    await gradedRecruiterMail("B");
    const requestId = await fileReply(reply());
    await later();
    expect((await readApprovedReplies(db, candidateId)).map((r) => r.requestId)).toEqual([
      requestId,
    ]);
  });

  it("leaves it out once Paul regrades the email to F", async () => {
    await gradedRecruiterMail("B");
    await fileReply(reply());
    const regraded = await regradeRecruiterMessage(db, {
      candidateId,
      gmailMessageId: RECRUITER_MESSAGE,
      grade: "F",
    });
    if (!regraded.ok) throw new Error(regraded.error.kind);
    await later();
    expect(await readApprovedReplies(db, candidateId)).toEqual([]);
  });

  it("withdraws it for Paul on the regrade, so the feed says so", async () => {
    await gradedRecruiterMail("A");
    const requestId = await fileReply(reply());
    const regraded = await regradeRecruiterMessage(db, {
      candidateId,
      gmailMessageId: RECRUITER_MESSAGE,
      grade: "D",
    });
    if (!regraded.ok) throw new Error(regraded.error.kind);
    const withdrawn = (await db.execute(sql`
      select withdrawn_by from approval_withdrawal where request_id = ${requestId}`)) as unknown as {
      rows: { withdrawn_by: string }[];
    };
    expect(withdrawn.rows.map((r) => r.withdrawn_by)).toEqual(["user"]);
  });

  it("keeps it when the regrade still takes the same sentence", async () => {
    await gradedRecruiterMail("A");
    const requestId = await fileReply(reply());
    const regraded = await regradeRecruiterMessage(db, {
      candidateId,
      gmailMessageId: RECRUITER_MESSAGE,
      grade: "B",
    });
    if (!regraded.ok) throw new Error(regraded.error.kind);
    await later();
    expect((await readApprovedReplies(db, candidateId)).map((r) => r.requestId)).toEqual([
      requestId,
    ]);
  });

  it("leaves it out once a regrade picks another sentence", async () => {
    await gradedRecruiterMail("A");
    await fileReply(reply());
    const regraded = await regradeRecruiterMessage(db, {
      candidateId,
      gmailMessageId: RECRUITER_MESSAGE,
      grade: "D",
    });
    if (!regraded.ok) throw new Error(regraded.error.kind);
    await later();
    expect(await readApprovedReplies(db, candidateId)).toEqual([]);
  });
});

describe("daily limits of the two reply kinds (ADR-0053)", () => {
  // Graded recruiter emails, one reply each, filed in turn.
  async function recruiterReplies(count: number): Promise<(string | null)[]> {
    const rules: (string | null)[] = [];
    for (let n = 0; n < count; n += 1) {
      const message = `18c3f0a2b4d6e9${n.toString(16).padStart(2, "0")}`;
      rules.push((await decisionOf(await fileReplyFor(reply(), message)))?.rule ?? null);
    }
    return rules;
  }

  it("holds the built-in recruiter reply rule to its own limit", async () => {
    const max = BUILT_IN_KIND_RULES.recruiter_reply.maxPerDay;
    expect(await recruiterReplies(max + 1)).toEqual([
      ...Array(max).fill("Recruiter replies by default"),
      null,
    ]);
  });

  it("counts recruiter replies apart from follow-ups, though both are email replies", async () => {
    await recruiterReplies(BUILT_IN_KIND_RULES.recruiter_reply.maxPerDay);
    await nudgeLink();
    expect((await decisionOf(await fileReply(nudge())))?.rule).toBe("Follow-ups by default");
  });

  it("says a paused kind is why a reply waits", async () => {
    await gradedRecruiterMail("B");
    await pause("agent:auto-recruiter-reply");
    const filed = await fileReplyDraft(db, { candidateId, reply: reply() });
    expect(filed.ok && filed.value.outcome).toEqual({ auto: false, why: "kind_paused" });
  });
});

// A recruiter reply on another graded message, for a case that needs a second live reply.
async function fileReplyFor(r: ReplyPackage, message: string): Promise<string> {
  await recordMailLink(db, {
    candidateId,
    message: { id: message, threadId: "18c3f0a2b4d6e8cc", receivedAt: T0 },
    decision: { kind: "queued", reason: "no_match" },
  });
  const graded = await recordRecruiterGrade(db, {
    candidateId,
    gmailMessageId: message,
    grade: { grade: "B", points: 4, reasons: ["title:exact"], confidence: "normal" },
  });
  if (!graded.ok) throw new Error(graded.error.kind);
  return fileReply({ ...r, gmailMessageId: message, threadId: "18c3f0a2b4d6e8cc" });
}

// --- The database's own checks (migration 0156) ---

const MIGRATION = "../migrations/0156_builtin_kind_rules.sql";
const migration = () => readFileSync(fileURLToPath(new URL(MIGRATION, import.meta.url)), "utf8");

describe("the database's checks of the built-in rules (ADR-0053 item 3)", () => {
  async function forcedDecision(
    kind: string,
    rule: string,
    setId: string | null,
    replyBody: string | null = null,
  ): Promise<string | null> {
    return sqlState(
      db.transaction(async (tx) => {
        const [request] = await tx
          .insert(approvalRequest)
          .values({
            candidateId,
            kind,
            subject:
              kind === "email_reply"
                ? replySubject(RECRUITER_MESSAGE)
                : `${kind}:00000000-0000-4000-8000-0000000000cc`,
            contentSha256: "d".repeat(64),
            facts: null,
            actor: "system",
            idempotencyKey: `forced:${kind}`,
            requestedAt: T0,
          })
          .returning({ id: approvalRequest.id, sha: approvalRequest.contentSha256 });
        if (!request) throw new Error("no request");
        await tx.insert(approvalDecision).values({
          candidateId,
          requestId: request.id,
          decision: "approved",
          decidedBy: "policy",
          policySetId: setId,
          ruleName: rule,
          decidedAt: T0,
          effectiveAt: T0,
        });
        if (replyBody !== null) {
          await tx.execute(sql`
            insert into reply_draft (candidate_id, request_id, gmail_message_id, thread_id,
              to_address, subject, in_reply_to, "references", body, reply_to_other_domain, cites,
              follow_ups, content_sha256)
            values (${candidateId}, ${request.id}, ${RECRUITER_MESSAGE}, ${"18c3f0a2b4d6e8bb"},
              ${"sam@recruiting.example"}, ${"Re: A role"}, ${"<r1@recruiting.example>"},
              ${'["<r1@recruiting.example>"]'}::jsonb, ${replyBody}, false, '[]'::jsonb,
              '[]'::jsonb, ${request.sha})`);
        }
      }),
    );
  }

  it("refuses a decision with no set under a name that isn't a built-in rule's", async () => {
    expect(await forcedDecision("prep_plan", "Made up", null)).toBe(CHECK_VIOLATION);
  });

  // The decision trigger allows a policy on a prep plan, and a prep plan is no reply, so only the
  // built-in check can refuse this.
  it("refuses a built-in follow-up decision on a prep plan", async () => {
    expect(await forcedDecision("prep_plan", "Follow-ups by default", null)).toBe(CHECK_VIOLATION);
  });

  // A real plan, filed while paused so it waits; only the switch can refuse a decision on it.
  async function decideFiled(requestId: string, rule: string): Promise<string | null> {
    return sqlState(
      db.insert(approvalDecision).values({
        candidateId,
        requestId,
        decision: "approved",
        decidedBy: "policy",
        policySetId: null,
        ruleName: rule,
        decidedAt: T0,
        effectiveAt: T0,
      }),
    );
  }

  it("refuses a built-in decision on a filed plan while its switch is paused", async () => {
    await pause("agent:auto-prep-plan");
    expect(await decideFiled(await prepPlanRequest(), "Prep plans by default")).toBe(
      CHECK_VIOLATION,
    );
  });

  it("allows a built-in decision on a filed plan while its switch is on", async () => {
    await pause("agent:auto-prep-plan");
    const requestId = await prepPlanRequest();
    const resumed = await setKillSwitch(db, {
      candidateId,
      subsystem: "agent:auto-prep-plan",
      enabled: true,
      actor: "user",
      reason: "Resumed in a test",
    });
    if (!resumed.ok) throw new Error("switch refused");
    expect(await decideFiled(requestId, "Prep plans by default")).toBe(null);
  });

  it("refuses Paul's own rule's decision while its kind's switch is paused", async () => {
    const setId = await rules([{ name: "Prep plans", kind: "prep_plan" }]);
    await pause("agent:auto-prep-plan");
    expect(await forcedDecision("prep_plan", "Prep plans", setId)).toBe(CHECK_VIOLATION);
  });

  // Filing through requestPrepPlanApproval, the allowed path, is covered above.
  it("refuses a built-in prep plan decision with no plan filed from a stored proposal", async () => {
    expect(await forcedDecision("prep_plan", "Prep plans by default", null)).toBe(CHECK_VIOLATION);
  });

  it("allows a recruiter reply rule's decision on the stored letter's reply", async () => {
    await gradedRecruiterMail("C");
    const body = `Hi, Thank you for reaching out. ${RECRUITER_REPLY_SENTENCES.more_info}`;
    expect(await forcedDecision("email_reply", "Recruiter replies by default", null, body)).toBe(
      null,
    );
  });

  it("refuses a recruiter reply rule's decision on another letter's reply", async () => {
    await gradedRecruiterMail("C");
    const body = `Hi, Thank you for reaching out. ${RECRUITER_REPLY_SENTENCES.interested}`;
    expect(await forcedDecision("email_reply", "Recruiter replies by default", null, body)).toBe(
      CHECK_VIOLATION,
    );
  });

  it("refuses a nudge rule's decision on a recruiter reply", async () => {
    await gradedRecruiterMail("C");
    const body = `Hi, Thank you for reaching out. ${RECRUITER_REPLY_SENTENCES.more_info}`;
    expect(await forcedDecision("email_reply", "Follow-ups by default", null, body)).toBe(
      CHECK_VIOLATION,
    );
  });

  it("names the built-in rules and switches exactly as the domain does", () => {
    const text = migration();
    const named = Object.values(BUILT_IN_KIND_RULES).every(
      (r) => text.includes(`'${r.name}'`) && text.includes(`'${r.pauseSwitch}'`),
    );
    expect(named).toBe(true);
  });

  it("accepts exactly the recruiter reply bodies isRecruiterReplyBody accepts, per letter", async () => {
    const found = [
      ...migration().matchAll(/letter (?:IN \('A', 'B'\)|= '([CD])') AND body ~ '((?:[^']|'')*)'/g),
    ];
    const patterns: [RecruiterGradeLetter[], string][] = found.map((m) => [
      m[1] === undefined ? ["A", "B"] : [m[1] as RecruiterGradeLetter],
      (m[2] ?? "").replaceAll("''", "'"),
    ]);
    const bodies = [
      ...Object.values(RECRUITER_REPLY_SENTENCES).flatMap((s) => [
        `Hi, Thank you for reaching out. ${s}`,
        `Hi Jo, Thank you for reaching out. ${s}`,
        `Hi Jo Smith, Thank you for reaching out. ${s}`,
        `Hi jo, Thank you for reaching out. ${s}`,
        `Hi, Thank you for reaching out. ${s} Call me.`,
      ]),
    ];
    const inSql: boolean[] = [];
    const inCode: boolean[] = [];
    for (const [letters, pattern] of patterns) {
      for (const letter of letters) {
        for (const body of bodies) {
          const result = (await db.execute(sql`select ${body} ~ ${pattern} as ok`)) as unknown as {
            rows: { ok: boolean }[];
          };
          inSql.push(result.rows[0]?.ok ?? false);
          inCode.push(isRecruiterReplyBody(body, letter));
        }
      }
    }
    expect([patterns.length, inSql]).toEqual([3, inCode]);
  });
});
