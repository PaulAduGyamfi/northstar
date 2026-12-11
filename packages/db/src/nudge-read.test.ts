import { ApplicationId, CandidateId } from "@northstar/domain";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Db } from "./db.js";
import { recordMailClassification } from "./mail-classification-write.js";
import { recordMailLink } from "./mail-link-write.js";
import { decideMailStatusProposal, recordMailStatusProposal } from "./mail-status-write.js";
import { readNudgeCandidates } from "./nudge-read.js";
import { createApplication } from "./origin-write.js";
import { fileReplyDraft } from "./reply-write.js";
import { candidate, company, job } from "./schema.js";
import { createTestDb } from "./test/pglite.js";
import { transitionApplication } from "./transition-application.js";

// What the follow-up nudge check reads (NS-237 slice 3), on PGlite. Invented ids only.

let db: Db;
let close: () => Promise<void>;
let candidateId: CandidateId;

beforeEach(async () => {
  ({ db, close } = await createTestDb());
  candidateId = await newCandidate();
});
afterEach(() => close());

async function newCandidate(): Promise<CandidateId> {
  const [c] = await db.insert(candidate).values({ displayName: "Test Candidate" }).returning();
  if (!c) throw new Error("no candidate");
  return CandidateId.parse(c.id);
}

async function newApplication(
  owner: CandidateId,
  name: string,
  status: "submitted" | "awaiting_approval",
): Promise<string> {
  const [co] = await db.insert(company).values({ candidateId: owner, name }).returning();
  if (!co) throw new Error("no company");
  const [j] = await db
    .insert(job)
    .values({
      candidateId: owner,
      companyId: co.id,
      title: "Engineer",
      url: `https://jobs.example.com/${name}`,
    })
    .returning();
  if (!j) throw new Error("no job");
  const created = await createApplication(db, {
    candidateId: owner,
    jobId: j.id,
    ...(status === "submitted"
      ? { status: "submitted", submittedVia: "by_hand" }
      : { status: "awaiting_approval" }),
    startedBy: status === "submitted" ? "outside" : "northstar",
    idempotencyKey: `test:${name}`,
  });
  if (!created.ok) throw new Error(created.error.kind);
  return created.value.applicationId;
}

const at = (day: number) => new Date(Date.UTC(2026, 10, day, 12));

async function link(
  owner: CandidateId,
  applicationId: string,
  id: string,
  day: number,
  // Who vouched for the sender: the company's own domain by default.
  by: "company" | "ats" | null = "company",
) {
  await recordMailLink(db, {
    candidateId: owner,
    message: { id, threadId: "18c3f0a2b4d6e8aa", receivedAt: at(day) },
    decision: {
      kind: "linked",
      applicationId,
      step: "tag",
      senderVerified: by !== null,
      verifiedBy: by,
    },
  });
}

async function fileDraft(owner: CandidateId, gmailMessageId: string) {
  const filed = await fileReplyDraft(db, {
    candidateId: owner,
    reply: {
      gmailMessageId,
      threadId: "18c3f0a2b4d6e8aa",
      envelope: {
        to: "jo@acme.example",
        subject: "Re: Your application",
        inReplyTo: "<m2@acme.example>",
        references: ["<m2@acme.example>"],
      },
      replyToOtherDomain: false,
      body: "Hi Jo, thank you.",
      cites: [],
      followUps: [],
    },
  });
  if (!filed.ok) throw new Error(filed.error.kind);
}

describe("readNudgeCandidates", () => {
  it("reads each application in a nudge stage with its last move, newest mail and filed flag", async () => {
    const acme = await newApplication(candidateId, "acme", "submitted");
    const moved = await transitionApplication(db, {
      candidateId,
      applicationId: ApplicationId.parse(acme),
      from: "submitted",
      to: "confirmed",
      actor: "system",
      reason: "Confirmation email",
      inputsSummary: "",
      links: [],
      idempotencyKey: "acme:confirmed",
      now: at(3),
    });
    if (!moved.ok) throw new Error(moved.error.kind);
    await link(candidateId, acme, "18c3f0a2b4d6e801", 2);
    await link(candidateId, acme, "18c3f0a2b4d6e802", 4);
    const quiet = await newApplication(candidateId, "globex", "submitted");
    await newApplication(candidateId, "initech", "awaiting_approval");
    const rows = await readNudgeCandidates(db, candidateId);
    const byId = new Map(rows.map((r) => [r.applicationId, r]));
    expect([
      rows.length,
      byId.get(acme),
      [byId.get(quiet)?.status, byId.get(quiet)?.lastMail, byId.get(quiet)?.replyFiled],
    ]).toEqual([
      2,
      {
        applicationId: acme,
        status: "confirmed",
        lastMoveAt: at(3),
        lastMail: {
          gmailMessageId: "18c3f0a2b4d6e802",
          threadId: "18c3f0a2b4d6e8aa",
          receivedAt: at(4),
          kind: null,
        },
        replyFiled: false,
        heldBy: null,
      },
      ["submitted", null, false],
    ]);
  });

  it("marks the newest message filed once a reply draft is filed for it", async () => {
    const acme = await newApplication(candidateId, "acme", "submitted");
    await link(candidateId, acme, "18c3f0a2b4d6e802", 4);
    await fileDraft(candidateId, "18c3f0a2b4d6e802");
    expect((await readNudgeCandidates(db, candidateId)).map((r) => r.replyFiled)).toEqual([true]);
  });

  it("reads no other candidate's applications or mail", async () => {
    const other = await newCandidate();
    const theirs = await newApplication(other, "umbrella", "submitted");
    await link(other, theirs, "18c3f0a2b4d6e8c1", 4);
    expect(await readNudgeCandidates(db, candidateId)).toEqual([]);
  });

  it("checks the filed flag on the newest message only, and only the candidate's own drafts", async () => {
    const acme = await newApplication(candidateId, "acme", "submitted");
    await link(candidateId, acme, "18c3f0a2b4d6e801", 2);
    await link(candidateId, acme, "18c3f0a2b4d6e802", 4);
    // A queued link (no application) changes nothing.
    await recordMailLink(db, {
      candidateId,
      message: { id: "18c3f0a2b4d6e8f9", threadId: "18c3f0a2b4d6e8aa", receivedAt: at(8) },
      decision: { kind: "queued", reason: "no_match" },
    });
    // A draft on the older message, and another candidate's draft on the newest.
    await fileDraft(candidateId, "18c3f0a2b4d6e801");
    await fileDraft(await newCandidate(), "18c3f0a2b4d6e802");
    const [row] = await readNudgeCandidates(db, candidateId);
    expect([row?.lastMail?.gmailMessageId, row?.replyFiled]).toEqual(["18c3f0a2b4d6e802", false]);
  });

  it("counts only mail from a vouched-for sender: unvouched mail neither replies nor resets", async () => {
    const acme = await newApplication(candidateId, "acme", "submitted");
    await link(candidateId, acme, "18c3f0a2b4d6e801", 2);
    await link(candidateId, acme, "18c3f0a2b4d6e809", 9, null);
    const [row] = await readNudgeCandidates(db, candidateId);
    expect(row?.lastMail).toEqual({
      gmailMessageId: "18c3f0a2b4d6e801",
      threadId: "18c3f0a2b4d6e8aa",
      receivedAt: at(2),
      kind: null,
    });
  });

  it("counts only mail the company's own domain vouched for, never a job site's pass alone (NS-345)", async () => {
    const acme = await newApplication(candidateId, "acme", "submitted");
    await link(candidateId, acme, "18c3f0a2b4d6e801", 2);
    // Newer mail only the job site's shared mail domain vouched for: it neither replies nor resets.
    await link(candidateId, acme, "18c3f0a2b4d6e809", 9, "ats");
    const [row] = await readNudgeCandidates(db, candidateId);
    expect(row?.lastMail?.gmailMessageId).toBe("18c3f0a2b4d6e801");
  });

  // NS-428: the company may have answered through a job site's mail; a nudge waits.
  it("holds the nudge when a newer email from any sender is sorted as more than the company's turn", async () => {
    const acme = await newApplication(candidateId, "acme", "submitted");
    const globex = await newApplication(candidateId, "globex", "submitted");
    await link(candidateId, acme, "18c3f0a2b4d6e801", 2);
    await link(candidateId, acme, "18c3f0a2b4d6e809", 9, "ats");
    await link(candidateId, globex, "18c3f0a2b4d6e811", 2);
    await link(candidateId, globex, "18c3f0a2b4d6e819", 9, "ats");
    const sort = (gmailMessageId: string, kind: string) =>
      recordMailClassification(db, {
        candidateId,
        gmailMessageId,
        result: { outcome: "classified", kind, stageSignal: "none", decidedBy: "rules" },
      });
    // A rejection through the job site's mail holds; its own confirmation never does.
    await sort("18c3f0a2b4d6e809", "rejection");
    await sort("18c3f0a2b4d6e819", "confirmation");
    const byId = new Map(
      (await readNudgeCandidates(db, candidateId)).map((r) => [r.applicationId, r.heldBy]),
    );
    expect([byId.get(acme), byId.get(globex)]).toEqual(["newer_mail", null]);
  });

  it("lets an old newer email that was never sorted stop holding the nudge", async () => {
    const acme = await newApplication(candidateId, "acme", "submitted");
    await link(candidateId, acme, "18c3f0a2b4d6e801", 2);
    // Received in November 2026, long before the test runs: past PENDING_HOLD_DAYS.
    await link(candidateId, acme, "18c3f0a2b4d6e809", 9, "ats");
    const [row] = await readNudgeCandidates(db, candidateId);
    expect(row?.heldBy).toBeNull();
  });

  it("holds the nudge while an email's rejection proposal waits for Paul, but not a confirmation's", async () => {
    const acme = await newApplication(candidateId, "acme", "submitted");
    const globex = await newApplication(candidateId, "globex", "submitted");
    await link(candidateId, acme, "18c3f0a2b4d6e801", 2);
    await link(candidateId, globex, "18c3f0a2b4d6e802", 2);
    const propose = (applicationId: string, gmailMessageId: string, rejection: boolean) =>
      recordMailStatusProposal(db, {
        candidateId,
        applicationId,
        gmailMessageId,
        kind: rejection ? "rejection" : "confirmation",
        from: "submitted",
        to: rejection ? "rejected" : "confirmed",
        reason: "sender_is_job_site",
      });
    await propose(acme, "18c3f0a2b4d6e801", true);
    await propose(globex, "18c3f0a2b4d6e802", false);
    const byId = new Map(
      (await readNudgeCandidates(db, candidateId)).map((r) => [r.applicationId, r.heldBy]),
    );
    expect([byId.get(acme), byId.get(globex)]).toEqual(["open_proposal", null]);
  });

  it("stops holding the nudge once Paul dismissed the proposal", async () => {
    const acme = await newApplication(candidateId, "acme", "submitted");
    await link(candidateId, acme, "18c3f0a2b4d6e801", 2);
    await recordMailStatusProposal(db, {
      candidateId,
      applicationId: acme,
      gmailMessageId: "18c3f0a2b4d6e801",
      kind: "rejection",
      from: "submitted",
      to: "rejected",
      reason: "sender_is_job_site",
    });
    await decideMailStatusProposal(db, {
      candidateId,
      gmailMessageId: "18c3f0a2b4d6e801",
      decision: "dismiss",
    });
    const [row] = await readNudgeCandidates(db, candidateId);
    expect(row?.heldBy).toBeNull();
  });

  it("stops holding the nudge once the proposal's move no longer applies, as the Inbox hides it", async () => {
    const acme = await newApplication(candidateId, "acme", "submitted");
    await link(candidateId, acme, "18c3f0a2b4d6e801", 2);
    await recordMailStatusProposal(db, {
      candidateId,
      applicationId: acme,
      gmailMessageId: "18c3f0a2b4d6e801",
      kind: "interview_request",
      from: "submitted",
      to: "in_process",
      reason: "sender_is_job_site",
    });
    // A later email moved the application there by itself: the proposal has nothing left to do.
    const moved = await transitionApplication(db, {
      candidateId,
      applicationId: ApplicationId.parse(acme),
      from: "submitted",
      to: "in_process",
      actor: "system",
      reason: "Interview email",
      inputsSummary: "",
      links: [],
      idempotencyKey: "acme:in_process",
      now: at(3),
    });
    expect(moved.ok).toBe(true);
    const [row] = await readNudgeCandidates(db, candidateId);
    expect(row?.heldBy).toBeNull();
  });

  it("leaves out a verified link stored before the vouching domain was recorded", async () => {
    const acme = await newApplication(candidateId, "acme", "submitted");
    await recordMailLink(db, {
      candidateId,
      message: { id: "18c3f0a2b4d6e801", threadId: "18c3f0a2b4d6e8aa", receivedAt: at(2) },
      decision: { kind: "linked", applicationId: acme, step: "tag", senderVerified: true },
    });
    const [row] = await readNudgeCandidates(db, candidateId);
    expect(row?.lastMail).toBeNull();
  });
});
