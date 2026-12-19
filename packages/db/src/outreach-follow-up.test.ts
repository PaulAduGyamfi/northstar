import { CandidateId } from "@northstar/domain";
import { and, eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { approvalRequest, approvalWithdrawal } from "./approval-schema.js";
import { decideApprovals, withdrawApproval } from "./approval-write.js";
import type { Db } from "./db.js";
import { mailLink } from "./mail-link-schema.js";
import { readApprovedOutreach } from "./outreach-approved-read.js";
import { claimOutreachDraft } from "./outreach-ledger.js";
import {
  addOutreachTarget,
  fileOutreachDraft,
  fileOutreachFollowUp,
  forgetOutreachTarget,
  optOutTarget,
  readOutreachDraft,
  stopOutreachFollowUps,
} from "./outreach-write.js";
import { recordDraft } from "./reply-ledger-write.js";
import { application, job } from "./schema.js";
import { createTestDb, seedApplication, setGateClock } from "./test/pglite.js";

// The one follow-up to a person (NS-538 slice 4c-3, OUT-006) on PGlite: filed only a week after
// the first note went into Gmail drafts, once, and closed when the company writes back. Invented
// people and example addresses only.

const DAY = 86_400_000;
// The Gate's clock starts at the real one: a draft record is stamped by the database's own now().
const T0 = new Date();

let db: Db;
let close: () => Promise<void>;
let candidateId: CandidateId;
let applicationId: string;
let companyId: string;
let targetId: string;

beforeEach(async () => {
  ({ db, close } = await createTestDb());
  const seeded = await seedApplication(db, "submitted");
  candidateId = CandidateId.parse(seeded.candidateId);
  applicationId = seeded.applicationId;
  companyId = seeded.companyId;
  await setGateClock(db, T0);
  const added = await addOutreachTarget(db, {
    candidateId,
    applicationId,
    contactId: null,
    firstName: "Dana",
    lastName: "Quill",
    role: "hiring_manager",
    knownFrom: "none",
    email: "dana.quill@initech.example",
    emailSource: "paul",
  });
  if (!added.ok) throw new Error(added.error.kind);
  targetId = added.id;
});
afterEach(() => close());

const later = (days: number) => setGateClock(db, new Date(T0.getTime() + days * DAY));

async function approve(requestId: string): Promise<string> {
  const decided = await decideApprovals(db, {
    candidateId,
    requestIds: [requestId],
    decision: "approve",
  });
  const result = decided.ok ? decided.value[0]?.result : null;
  if (!result?.ok) throw new Error("not decided");
  return result.value.decisionId;
}

// The first note, approved and (unless `write` is false) put in Paul's Gmail drafts.
async function firstNote(write = true): Promise<void> {
  const filed = await fileOutreachDraft(db, {
    candidateId,
    note: {
      targetId,
      to: "dana.quill@initech.example",
      subject: "About the Backend Engineer role",
      body: "Hi Dana, I'm applying for the Backend Engineer role at Example Corp.",
      cites: ["atom-1"],
    },
  });
  if (!filed.ok) throw new Error(filed.error.kind);
  const decisionId = await approve(filed.value.requestId);
  if (!write) return;
  await claimOutreachDraft(db, candidateId, decisionId);
  await recordDraft(db, candidateId, decisionId, "18c3f0a2b4d6bb01", "outreach");
}

// An email from the company's own domain, linked to the application.
async function companyWrote(receivedAt: Date, onApplication = applicationId): Promise<void> {
  await db.insert(mailLink).values({
    candidateId,
    gmailMessageId: "1a2b3c",
    gmailThreadId: "1a2b3c",
    applicationId: onApplication,
    step: "thread",
    queueReason: null,
    senderVerified: true,
    verifiedBy: "company",
    receivedAt,
  });
}

const followUp = () => fileOutreachFollowUp(db, { candidateId, targetId });
const kindOf = async () => {
  const r = await followUp();
  return r.ok ? "filed" : r.error.kind;
};

describe("fileOutreachFollowUp (NS-538 slice 4c-3)", () => {
  it("waits for the first note to be in Gmail drafts, then a week", async () => {
    const before = await kindOf();
    await firstNote(false);
    const approvedOnly = await kindOf();
    expect([before, approvedOnly]).toEqual(["NoFirstNote", "NoFirstNote"]);
  });

  it("refuses inside the week and files after it, as fixed words under its own subject", async () => {
    await firstNote();
    await later(6);
    const early = await kindOf();
    await later(8);
    const filed = await followUp();
    if (!filed.ok) throw new Error(filed.error.kind);
    const [request] = await db
      .select({ subject: approvalRequest.subject })
      .from(approvalRequest)
      .where(eq(approvalRequest.id, filed.value.requestId));
    const note = await readOutreachDraft(db, candidateId, filed.value.requestId);
    expect([
      early,
      request?.subject,
      note?.followUp,
      note?.subject,
      note?.body,
      note?.cites,
    ]).toEqual([
      "TooSoon",
      `outreach_follow_up:${targetId}`,
      true,
      "Following up: About the Backend Engineer role",
      "Hi Dana, I wanted to follow up on my earlier note. If you have a few minutes, I'd be glad to hear from you.",
      ["atom-1"],
    ]);
  });

  it("files one follow-up per person, ever: the same press again replays it", async () => {
    await firstNote();
    await later(8);
    const first = await followUp();
    const again = await followUp();
    const requests = await db
      .select({ id: approvalRequest.id })
      .from(approvalRequest)
      .where(eq(approvalRequest.subject, `outreach_follow_up:${targetId}`));
    expect([
      first.ok && again.ok && first.value.requestId === again.value.requestId,
      requests.length,
    ]).toEqual([true, 1]);
  });

  it("answers the note that went into Gmail drafts, never one Paul turned down", async () => {
    const turnedDown = await fileOutreachDraft(db, {
      candidateId,
      note: {
        targetId,
        to: "dana.quill@initech.example",
        subject: "A note Paul turned down",
        body: "Hi Dana, this one was turned down.",
        cites: ["atom-9"],
      },
    });
    if (!turnedDown.ok) throw new Error(turnedDown.error.kind);
    const rejected = await decideApprovals(db, {
      candidateId,
      requestIds: [turnedDown.value.requestId],
      decision: "reject",
      reason: "Not this one",
    });
    if (!rejected.ok) throw new Error("not rejected");
    await later(1);
    await firstNote();
    await later(9);
    const filed = await followUp();
    if (!filed.ok) throw new Error(filed.error.kind);
    const note = await readOutreachDraft(db, candidateId, filed.value.requestId);
    expect([note?.subject, note?.cites]).toEqual([
      "Following up: About the Backend Engineer role",
      ["atom-1"],
    ]);
  });

  it("refuses once the company wrote back from its own domain", async () => {
    await firstNote();
    await companyWrote(new Date(T0.getTime() + DAY));
    await later(8);
    expect(await kindOf()).toBe("CompanyReplied");
  });

  it("counts a reply about another application at the same company", async () => {
    await firstNote();
    const [j] = await db
      .insert(job)
      .values({
        candidateId,
        companyId: companyId,
        title: "Data Engineer",
        url: "https://jobs.example.com/data-engineer",
      })
      .returning();
    const [other] = await db
      .insert(application)
      .values({ candidateId, jobId: j?.id ?? "", status: "submitted" })
      .returning();
    await companyWrote(new Date(T0.getTime() + DAY), other?.id);
    await later(8);
    expect(await kindOf()).toBe("CompanyReplied");
  });

  it("doesn't count a reply received before the person was picked", async () => {
    await firstNote();
    await companyWrote(new Date(T0.getTime() - DAY));
    await later(8);
    expect(await kindOf()).toBe("filed");
  });
});

describe("stopOutreachFollowUps (NS-538 slice 4c-3)", () => {
  it("closes an open follow-up once the company wrote back, and leaves the first note", async () => {
    await firstNote();
    await later(8);
    const filed = await followUp();
    if (!filed.ok) throw new Error(filed.error.kind);
    const none = await stopOutreachFollowUps(db, candidateId);
    await companyWrote(new Date(T0.getTime() + 8 * DAY));
    const closed = await stopOutreachFollowUps(db, candidateId);
    const withdrawals = await db
      .select({ requestId: approvalWithdrawal.requestId, reason: approvalWithdrawal.reason })
      .from(approvalWithdrawal)
      .where(eq(approvalWithdrawal.candidateId, candidateId));
    expect([none, closed, withdrawals, await stopOutreachFollowUps(db, candidateId)]).toEqual([
      0,
      1,
      [{ requestId: filed.value.requestId, reason: "company_replied" }],
      0,
    ]);
  });

  it("can't close a follow-up for that reason while the company hasn't written", async () => {
    await firstNote();
    await later(8);
    const filed = await followUp();
    if (!filed.ok) throw new Error(filed.error.kind);
    const refused = await withdrawApproval(db, {
      candidateId,
      requestId: filed.value.requestId,
      by: "system",
      companyReplied: true,
    });
    const open = await db
      .select({ id: approvalWithdrawal.id })
      .from(approvalWithdrawal)
      .where(
        and(
          eq(approvalWithdrawal.candidateId, candidateId),
          eq(approvalWithdrawal.requestId, filed.value.requestId),
        ),
      );
    expect([refused.ok, open]).toEqual([false, []]);
  });

  it("leaves a follow-up already in Gmail drafts, and never closes a first note", async () => {
    await firstNote();
    await later(8);
    const filed = await followUp();
    if (!filed.ok) throw new Error(filed.error.kind);
    const decisionId = await approve(filed.value.requestId);
    await later(9);
    await claimOutreachDraft(db, candidateId, decisionId);
    await recordDraft(db, candidateId, decisionId, "18c3f0a2b4d6bb02", "outreach");
    await companyWrote(new Date(T0.getTime() + 9 * DAY));
    const closed = await stopOutreachFollowUps(db, candidateId);
    const [first] = await db
      .select({ id: approvalRequest.id })
      .from(approvalRequest)
      .where(eq(approvalRequest.subject, `outreach:${targetId}`));
    const refused = await withdrawApproval(db, {
      candidateId,
      requestId: first?.id ?? "",
      by: "system",
      companyReplied: true,
    });
    expect([closed, refused.ok]).toEqual([0, false]);
  });

  it("never lists an approved follow-up for Gmail once the company wrote back", async () => {
    await firstNote();
    await later(8);
    const filed = await followUp();
    if (!filed.ok) throw new Error(filed.error.kind);
    await approve(filed.value.requestId);
    await later(9);
    const before = (await readApprovedOutreach(db, candidateId)).map((r) => r.requestId);
    await companyWrote(new Date(T0.getTime() + 9 * DAY));
    expect([before, await readApprovedOutreach(db, candidateId)]).toEqual([
      [filed.value.requestId],
      [],
    ]);
  });
});

describe("opting out and forgetting close a follow-up too (NS-538 slice 4c-3)", () => {
  const openFollowUp = async () => {
    await firstNote();
    await later(8);
    const filed = await followUp();
    if (!filed.ok) throw new Error(filed.error.kind);
    return filed.value.requestId;
  };
  const closedBy = async (requestId: string) =>
    (
      await db
        .select({ by: approvalWithdrawal.withdrawnBy })
        .from(approvalWithdrawal)
        .where(eq(approvalWithdrawal.requestId, requestId))
    ).map((w) => w.by);

  it("an opt-out closes the open follow-up", async () => {
    const requestId = await openFollowUp();
    await optOutTarget(db, candidateId, targetId);
    expect(await closedBy(requestId)).toEqual(["user"]);
  });

  it("Forget closes the open follow-up before deleting its note", async () => {
    const requestId = await openFollowUp();
    await forgetOutreachTarget(db, candidateId, targetId);
    expect(await closedBy(requestId)).toEqual(["user"]);
  });
});
