import { ApplicationId, CandidateId } from "@northstar/domain";
import { and, eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { type AnswerDraftInput, editAnswerDraft, fileAnswerDraft } from "./answer-draft-write.js";
import { approvalWithdrawal } from "./approval-schema.js";
import { decideApprovals, listPendingApprovals, requestApproval } from "./approval-write.js";
import type { Db } from "./db.js";
import { recordPostingCheck } from "./liveness-write.js";
import { readPipelineWork } from "./pipeline-state-read.js";
import {
  putBackInQueue,
  putBackKey,
  readKept,
  readPutBackable,
  removeFromQueue,
  removeKey,
  setKept,
} from "./queue-actions-write.js";
import { application, domainEvent, job } from "./schema.js";
import { createTestDb, seedApplication } from "./test/pglite.js";
import { refuseRequeuedRound, transitionApplication } from "./transition-application.js";

// Paul's queue actions (NS-405 slice 2), on PGlite. Synthetic jobs and ids only.

const SHA = "a".repeat(64);
const PACKAGE = "4c1e2d3f-4a5b-4c6d-8e7f-9a0b1c2d3e4f";

let db: Db;
let close: () => Promise<void>;
let candidateId: CandidateId;
let applicationId: string;
let companyId: string;

beforeEach(async () => {
  ({ db, close } = await createTestDb());
  const seeded = await seedApplication(db, "queued");
  candidateId = CandidateId.parse(seeded.candidateId);
  applicationId = seeded.applicationId;
  companyId = seeded.companyId;
});
afterEach(() => close());

const statusOf = async (id = applicationId) =>
  (await db.select({ s: application.status }).from(application).where(eq(application.id, id)))[0]
    ?.s;

const removals = () =>
  db
    .select({ actor: domainEvent.actor, payload: domainEvent.payload })
    .from(domainEvent)
    .where(
      and(
        eq(domainEvent.candidateId, candidateId),
        eq(domainEvent.idempotencyKey, removeKey(applicationId)),
      ),
    );

// The application's package round as preparePackage leaves it: queued → package_ready (the key
// names the package), filed with the Gate, then awaiting_approval. Returns the request id.
async function fileRound(): Promise<string> {
  const move = (from: "queued" | "package_ready", to: "package_ready" | "awaiting_approval") =>
    transitionApplication(db, {
      candidateId,
      applicationId: ApplicationId.parse(applicationId),
      from,
      to,
      actor: "system",
      reason: "Package round",
      inputsSummary: "",
      links: [],
      idempotencyKey: `application:${applicationId}:package:${PACKAGE}:${to}`,
    });
  await move("queued", "package_ready");
  const filed = await requestApproval(db, {
    candidateId,
    kind: "application_package",
    subject: `application_package:${PACKAGE}`,
    contentSha256: SHA,
    facts: null,
    actor: "system",
    idempotencyKey: `package:${PACKAGE}`,
  });
  if (!filed.ok) throw new Error(filed.error.kind);
  await move("package_ready", "awaiting_approval");
  return filed.value.requestId;
}

// An answer draft for this application: one of its own job's questions, or a known one.
let answers = 0;
const draft = (own: boolean): AnswerDraftInput => {
  answers += 1;
  return {
    candidateId,
    answerId: `00000000-0000-4000-8000-${String(answers).padStart(12, "0")}`,
    applicationId,
    fieldName: `question_${answers}`,
    ...(own
      ? {
          canonicalId: "field-0123456789abcdef",
          kind: "this_application" as const,
          question: "What would you change about our onboarding flow?",
        }
      : { canonicalId: "why-this-company", kind: "company_specific" as const }),
    shortText: "I led a billing migration and want to do that work here.",
    longText: null,
    confidence: 0.9,
    storyIds: [],
    atomIds: [],
  };
};

const withdrawnRequests = async () =>
  (await db.select({ id: approvalWithdrawal.requestId }).from(approvalWithdrawal)).map((w) => w.id);

// A second queued application, for another job of the same company.
async function secondApplication(): Promise<string> {
  const [j] = await db
    .insert(job)
    .values({
      candidateId,
      companyId,
      title: "Data Engineer",
      url: "https://jobs.example.com/data-engineer",
    })
    .returning();
  const [a] = await db
    .insert(application)
    // Created a minute later, so it is the fresher of the two without a star.
    .values({
      candidateId,
      jobId: j?.id as string,
      status: "queued",
      createdAt: new Date(Date.now() + 60_000),
    })
    .returning();
  return a?.id as string;
}

describe("removeFromQueue", () => {
  it("moves a queued application to withdrawn as Paul's removal", async () => {
    const r = await removeFromQueue(db, candidateId, applicationId);
    const [event] = await removals();
    expect([r.ok, await statusOf(), event?.actor, event?.payload.reasonCode]).toEqual([
      true,
      "withdrawn",
      "user",
      "removed_by_you",
    ]);
  });

  it("stores one removal when Paul clicks twice", async () => {
    await removeFromQueue(db, candidateId, applicationId);
    const second = await removeFromQueue(db, candidateId, applicationId);
    expect([second.ok && second.value.replayed, (await removals()).length]).toEqual([true, 1]);
  });

  it("closes the package waiting for Paul's OK, so it can never be approved and sent", async () => {
    const requestId = await fileRound();
    const r = await removeFromQueue(db, candidateId, applicationId);
    const pending = (await listPendingApprovals(db, candidateId)).map((p) => p.requestId);
    expect([r.ok && r.value.requestsClosed, pending.includes(requestId)]).toEqual([1, false]);
  });

  it("removes an application being prepared", async () => {
    await db
      .update(application)
      .set({ status: "package_ready" })
      .where(eq(application.id, applicationId));
    const r = await removeFromQueue(db, candidateId, applicationId);
    expect([r.ok, await statusOf()]).toEqual([true, "withdrawn"]);
  });

  it("closes an approved package, so a waiting run can never send it", async () => {
    const requestId = await fileRound();
    await decideApprovals(db, { candidateId, requestIds: [requestId], decision: "approve" });
    await removeFromQueue(db, candidateId, applicationId);
    expect(await withdrawnRequests()).toEqual([requestId]);
  });

  it("closes the answer to this job's own question and keeps a reusable one waiting", async () => {
    const own = await fileAnswerDraft(db, draft(true));
    const known = await fileAnswerDraft(db, draft(false));
    if (!own.ok || !known.ok) throw new Error("not filed");
    await removeFromQueue(db, candidateId, applicationId);
    const pending = (await listPendingApprovals(db, candidateId)).map((p) => p.requestId);
    expect([await withdrawnRequests(), pending.includes(known.value.requestId)]).toEqual([
      [own.value.requestId],
      true,
    ]);
  });

  it("closes on a second click what a first call left open after its move", async () => {
    const requestId = await fileRound();
    // The first call moved the application, then stopped before closing anything.
    await transitionApplication(db, {
      candidateId,
      applicationId: ApplicationId.parse(applicationId),
      from: "awaiting_approval",
      to: "withdrawn",
      actor: "user",
      reason: "",
      inputsSummary: "",
      links: [],
      reasonCode: "removed_by_you",
      idempotencyKey: removeKey(applicationId),
    });
    const second = await removeFromQueue(db, candidateId, applicationId);
    expect([second.ok && second.value, await withdrawnRequests()]).toEqual([
      { replayed: true, requestsClosed: 1 },
      [requestId],
    ]);
  });

  it("refuses an answer filed after the removal", async () => {
    await removeFromQueue(db, candidateId, applicationId);
    const filed = await fileAnswerDraft(db, draft(true));
    expect(filed.ok ? null : filed.error).toEqual({
      kind: "InvalidRequest",
      fields: ["applicationId"],
    });
  });

  it("still lets Paul edit a reusable answer that stays waiting after the removal", async () => {
    const known = await fileAnswerDraft(db, draft(false));
    if (!known.ok) throw new Error("not filed");
    await removeFromQueue(db, candidateId, applicationId);
    const edited = await editAnswerDraft(db, {
      candidateId,
      requestId: known.value.requestId,
      text: "I want to keep building billing systems that people trust.",
    });
    expect(edited.ok).toBe(true);
  });

  it("refuses a package round filed after the removal", async () => {
    await removeFromQueue(db, candidateId, applicationId);
    const refused = await db.transaction((tx) =>
      refuseRequeuedRound(tx, candidateId, applicationId, PACKAGE),
    );
    expect(refused).toBe(true);
  });

  it("refuses an application that already went out", async () => {
    await db
      .update(application)
      .set({ status: "submitted" })
      .where(eq(application.id, applicationId));
    const r = await removeFromQueue(db, candidateId, applicationId);
    expect([r.ok ? null : r.error.kind, await statusOf()]).toEqual(["NotInQueue", "submitted"]);
  });

  it("refuses another candidate's application", async () => {
    const other = await seedApplication(db, "queued");
    const r = await removeFromQueue(db, candidateId, other.applicationId);
    expect([r.ok ? null : r.error.kind, await statusOf(other.applicationId)]).toEqual([
      "NotFound",
      "queued",
    ]);
  });
});

describe("setKept", () => {
  it("stars a queued application, and the same star again stores nothing", async () => {
    const first = await setKept(db, candidateId, applicationId, true);
    const again = await setKept(db, candidateId, applicationId, true);
    expect([
      first.ok && first.value.changed,
      again.ok && again.value.changed,
      [...(await readKept(db, candidateId, [applicationId]))],
    ]).toEqual([true, false, [applicationId]]);
  });

  it("takes a star off", async () => {
    await setKept(db, candidateId, applicationId, true);
    await setKept(db, candidateId, applicationId, false);
    expect((await readKept(db, candidateId, [applicationId])).size).toBe(0);
  });

  it("refuses to star an application that already went out", async () => {
    await db
      .update(application)
      .set({ status: "submitted" })
      .where(eq(application.id, applicationId));
    const r = await setKept(db, candidateId, applicationId, true);
    expect(r.ok ? null : r.error.kind).toBe("NotInQueue");
  });

  it("puts a starred application first in the starter's order", async () => {
    const newer = await secondApplication();
    const first = async () => (await readPipelineWork(db, candidateId)).toPrepare[0]?.applicationId;
    const before = await first();
    await setKept(db, candidateId, applicationId, true);
    expect([before, await first()]).toEqual([newer, applicationId]);
  });

  it("puts an application back in its place once its star is taken off", async () => {
    const newer = await secondApplication();
    await setKept(db, candidateId, applicationId, true);
    await setKept(db, candidateId, applicationId, false);
    const work = await readPipelineWork(db, candidateId);
    expect(work.toPrepare[0]?.applicationId).toBe(newer);
  });
});

// Paul's "Put it back" (NS-417, #993: he chose "Put it back any time").
describe("putBackInQueue", () => {
  it("puts a job Paul removed back in his queue as his own move", async () => {
    await removeFromQueue(db, candidateId, applicationId);
    const r = await putBackInQueue(db, candidateId, applicationId);
    const [event] = await db
      .select({ actor: domainEvent.actor, payload: domainEvent.payload })
      .from(domainEvent)
      .where(eq(domainEvent.idempotencyKey, putBackKey(applicationId, 1)));
    expect([r.ok && r.value.replayed, await statusOf(), event]).toEqual([
      false,
      "queued",
      { actor: "user", payload: { from: "withdrawn", to: "queued", reasonCode: "put_back" } },
    ]);
  });

  it("answers a second click as already done and stores one move", async () => {
    await removeFromQueue(db, candidateId, applicationId);
    await putBackInQueue(db, candidateId, applicationId);
    const again = await putBackInQueue(db, candidateId, applicationId);
    const moves = await db
      .select({ id: domainEvent.id })
      .from(domainEvent)
      .where(eq(domainEvent.idempotencyKey, putBackKey(applicationId, 1)));
    expect([again.ok && again.value.replayed, moves.length]).toEqual([true, 1]);
  });

  it("lets Paul remove the job again after putting it back, and put it back again", async () => {
    await removeFromQueue(db, candidateId, applicationId);
    await putBackInQueue(db, candidateId, applicationId);
    const removedAgain = await removeFromQueue(db, candidateId, applicationId);
    const statusAfterRemoval = await statusOf();
    const back = await putBackInQueue(db, candidateId, applicationId);
    expect([
      removedAgain.ok && removedAgain.value.replayed,
      statusAfterRemoval,
      back.ok && back.value.replayed,
      await statusOf(),
    ]).toEqual([false, "withdrawn", false, "queued"]);
  });

  it("keeps the closed package closed, so Northstar prepares the job again", async () => {
    const requestId = await fileRound();
    await removeFromQueue(db, candidateId, applicationId);
    await putBackInQueue(db, candidateId, applicationId);
    expect([
      await withdrawnRequests(),
      (await listPendingApprovals(db, candidateId)).map((p) => p.requestId),
      (await readPipelineWork(db, candidateId)).toPrepare.map((w) => w.applicationId),
    ]).toEqual([[requestId], [], [applicationId]]);
  });

  it("closes a package a stopped removal left approved before it puts the job back", async () => {
    const requestId = await fileRound();
    const decided = await decideApprovals(db, {
      candidateId,
      requestIds: [requestId],
      decision: "approve",
    });
    if (!decided.ok) throw new Error(decided.error.kind);
    // The removal moved the application, then stopped before closing anything.
    await transitionApplication(db, {
      candidateId,
      applicationId: ApplicationId.parse(applicationId),
      from: "awaiting_approval",
      to: "withdrawn",
      actor: "user",
      reason: "",
      inputsSummary: "",
      links: [],
      reasonCode: "removed_by_you",
      idempotencyKey: removeKey(applicationId),
    });
    const back = await putBackInQueue(db, candidateId, applicationId);
    expect([back.ok, await withdrawnRequests(), await statusOf()]).toEqual([
      true,
      [requestId],
      "queued",
    ]);
  });

  it("names a new preparation run once the job is back, so it needn't wait for tomorrow", async () => {
    const before = (await readPipelineWork(db, candidateId)).toPrepare[0]?.resumeKey;
    await removeFromQueue(db, candidateId, applicationId);
    await putBackInQueue(db, candidateId, applicationId);
    const after = (await readPipelineWork(db, candidateId)).toPrepare[0]?.resumeKey;
    expect([before, after?.startsWith("p")]).toEqual([undefined, true]);
  });

  it("refuses a job whose posting closed after Paul removed it, and offers no button", async () => {
    await removeFromQueue(db, candidateId, applicationId);
    const [row] = await db
      .select({ jobId: application.jobId })
      .from(application)
      .where(eq(application.id, applicationId));
    // Two closed answers in a row close a posting.
    for (const _ of [1, 2]) {
      await recordPostingCheck(db, {
        candidateId,
        jobId: row?.jobId ?? "",
        outcome: "closed",
        ats: "greenhouse",
      });
    }
    const r = await putBackInQueue(db, candidateId, applicationId);
    expect([
      r.ok ? null : r.error.kind,
      await statusOf(),
      [...(await readPutBackable(db, candidateId, [applicationId]))],
    ]).toEqual(["PostingClosed", "withdrawn", []]);
  });

  it("refuses a job withdrawn another way, such as a closed posting", async () => {
    await transitionApplication(db, {
      candidateId,
      applicationId: ApplicationId.parse(applicationId),
      from: "queued",
      to: "withdrawn",
      actor: "system",
      reason: "",
      inputsSummary: "",
      links: [],
      reasonCode: "posting_closed",
      idempotencyKey: `application:${applicationId}:posting_closed`,
    });
    const r = await putBackInQueue(db, candidateId, applicationId);
    expect([r.ok ? null : r.error.kind, await statusOf()]).toEqual(["NotRemoved", "withdrawn"]);
  });

  it("refuses an application Paul never removed", async () => {
    const r = await putBackInQueue(db, candidateId, applicationId);
    expect(r.ok ? null : r.error.kind).toBe("NotRemoved");
  });

  it("refuses another candidate's application", async () => {
    const other = await seedApplication(db, "queued");
    await removeFromQueue(db, CandidateId.parse(other.candidateId), other.applicationId);
    const r = await putBackInQueue(db, candidateId, other.applicationId);
    expect([r.ok ? null : r.error.kind, await statusOf(other.applicationId)]).toEqual([
      "NotFound",
      "withdrawn",
    ]);
  });

  it("refuses the move to anyone but Paul, and without its reason code", async () => {
    await removeFromQueue(db, candidateId, applicationId);
    const move = (actor: "system" | "user", reasonCode?: "put_back") =>
      transitionApplication(db, {
        candidateId,
        applicationId: ApplicationId.parse(applicationId),
        from: "withdrawn",
        to: "queued",
        actor,
        reason: "",
        inputsSummary: "",
        links: [],
        ...(reasonCode ? { reasonCode } : {}),
        idempotencyKey: putBackKey(applicationId, 1),
      });
    const [bySystem, noCode] = [await move("system", "put_back"), await move("user")];
    expect([
      bySystem.ok ? null : bySystem.error.kind,
      noCode.ok ? null : noCode.error.kind,
      await statusOf(),
    ]).toEqual(["NotPutBack", "NotPutBack", "withdrawn"]);
  });

  it("refuses a key that names another application", async () => {
    await removeFromQueue(db, candidateId, applicationId);
    const r = await transitionApplication(db, {
      candidateId,
      applicationId: ApplicationId.parse(applicationId),
      from: "withdrawn",
      to: "queued",
      actor: "user",
      reason: "",
      inputsSummary: "",
      links: [],
      reasonCode: "put_back",
      idempotencyKey: putBackKey("4c1e2d3f-4a5b-4c6d-8e7f-9a0b1c2d3e40", 1),
    });
    expect(r.ok ? null : r.error.kind).toBe("NotPutBack");
  });
});

describe("readPutBackable", () => {
  it("lists only applications Paul removed and that are still withdrawn", async () => {
    const other = await secondApplication();
    await removeFromQueue(db, candidateId, applicationId);
    const before = [...(await readPutBackable(db, candidateId, [applicationId, other]))];
    await putBackInQueue(db, candidateId, applicationId);
    expect([before, [...(await readPutBackable(db, candidateId, [applicationId, other]))]]).toEqual(
      [[applicationId], []],
    );
  });
});
