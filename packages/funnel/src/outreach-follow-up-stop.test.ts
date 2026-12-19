import {
  addOutreachTarget,
  approvalSchema,
  claimOutreachDraft,
  type Db,
  decideApprovals,
  fileOutreachDraft,
  fileOutreachFollowUp,
  mailLinkSchema,
  recordDraft,
  stopOutreachFollowUps,
} from "@northstar/db";
import { createTestDb, seedApplication, setGateClock } from "@northstar/db/testing";
import { CandidateId } from "@northstar/domain";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { stopFollowUpsStep } from "./inbox-run.js";

// The inbox pass's follow-up stop (NS-538 slice 4c-3, OUT-006): once a reply from the company's
// own domain is linked, the next inbox read closes the person's open follow-up. On PGlite, the
// way runInboxWith binds it. Invented people and example addresses only.

const DAY = 86_400_000;
const T0 = new Date();

let db: Db;
let close: () => Promise<void>;
let candidateId: CandidateId;
let applicationId: string;
let followUpId: string;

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

beforeEach(async () => {
  ({ db, close } = await createTestDb());
  const seeded = await seedApplication(db, "submitted");
  candidateId = CandidateId.parse(seeded.candidateId);
  applicationId = seeded.applicationId;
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
  // The first note, approved and in Paul's Gmail drafts; a week later, the follow-up.
  const filed = await fileOutreachDraft(db, {
    candidateId,
    note: {
      targetId: added.id,
      to: "dana.quill@initech.example",
      subject: "About the Backend Engineer role",
      body: "Hi Dana, I'm applying for the Backend Engineer role at Example Corp.",
      cites: ["atom-1"],
    },
  });
  if (!filed.ok) throw new Error(filed.error.kind);
  const decisionId = await approve(filed.value.requestId);
  await claimOutreachDraft(db, candidateId, decisionId);
  await recordDraft(db, candidateId, decisionId, "18c3f0a2b4d6bb01", "outreach");
  await setGateClock(db, new Date(T0.getTime() + 8 * DAY));
  const followUp = await fileOutreachFollowUp(db, { candidateId, targetId: added.id });
  if (!followUp.ok) throw new Error(followUp.error.kind);
  followUpId = followUp.value.requestId;
});
afterEach(() => close());

const withdrawals = () =>
  db
    .select({ reason: approvalSchema.approvalWithdrawal.reason })
    .from(approvalSchema.approvalWithdrawal)
    .where(eq(approvalSchema.approvalWithdrawal.requestId, followUpId));

describe("the inbox pass's follow-up stop (NS-538 slice 4c-3)", () => {
  it("closes the open follow-up on the read after the company's reply is linked", async () => {
    const quiet = await stopFollowUpsStep(() => stopOutreachFollowUps(db, candidateId));
    const before = await withdrawals();
    await db.insert(mailLinkSchema.mailLink).values({
      candidateId,
      gmailMessageId: "1a2b3c",
      gmailThreadId: "1a2b3c",
      applicationId,
      step: "thread",
      queueReason: null,
      senderVerified: true,
      verifiedBy: "company",
      receivedAt: new Date(T0.getTime() + 8 * DAY),
    });
    const next = await stopFollowUpsStep(() => stopOutreachFollowUps(db, candidateId));
    expect([quiet, before, next, await withdrawals()]).toEqual([
      null,
      [],
      null,
      [{ reason: "company_replied" }],
    ]);
  });

  it("names a stop that failed by its error's class, never failing the pass", async () => {
    const failed = await stopFollowUpsStep(async () => {
      throw new TypeError("dana.quill@initech.example");
    });
    expect(failed).toBe("TypeError");
  });
});
