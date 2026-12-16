import { randomUUID } from "node:crypto";
import { type ApplicationId, CandidateId, type SubmittedVia } from "@northstar/domain";
import { eq, sql } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Db } from "./db.js";
import { recordMailClassification } from "./mail-classification-write.js";
import { decideQueuedThread } from "./mail-link-decision-write.js";
import { recordMailLink } from "./mail-link-write.js";
import {
  appliedNotifyKey,
  claimAppliedNotification,
  claimReplyNotification,
  readAppliedToNotify,
  readRepliesToNotify,
  replyNotifyKey,
} from "./push-event-write.js";
import { recordPushResult } from "./push-notify-write.js";
import { pushNotification } from "./push-schema.js";
import { domainEvent } from "./schema.js";
import { createTestDb, seedApplication, sqlState } from "./test/pglite.js";
import { transitionApplication } from "./transition-application.js";

// Pushes for an application sent and a company's reply (NS-374 item 23) on the real write paths,
// PGlite. Invented Gmail ids only.

const CHECK_VIOLATION = "23514";
// The Gate's clock for these tests: an hour after the events below are written.
const NOW = new Date("2026-11-25T12:00:00Z");
const SENT_AT = new Date("2026-11-25T11:00:00Z");

let db: Db;
let close: () => Promise<void>;
let candidateId: CandidateId;
let applicationId: string;

const gateNow = (at: Date) =>
  db.execute(sql`select set_config('northstar.gate_test_now', ${at.toISOString()}, false)`);

beforeEach(async () => {
  ({ db, close } = await createTestDb());
  const seeded = await seedApplication(db, "submitting");
  candidateId = CandidateId.parse(seeded.candidateId);
  applicationId = seeded.applicationId;
  await gateNow(NOW);
});
afterEach(() => close());

// Moves the seeded application to submitted, as the gateway or Paul's handoff would.
async function submit(via: SubmittedVia): Promise<void> {
  const moved = await transitionApplication(db, {
    candidateId,
    applicationId: applicationId as ApplicationId,
    from: "submitting",
    to: "submitted",
    actor: via === "handoff" ? "user" : "agent:apply",
    reason: "Submitted",
    inputsSummary: "test",
    links: [],
    idempotencyKey: randomUUID(),
    submittedVia: via,
    now: SENT_AT,
  });
  if (!moved.ok) throw new Error(`transition: ${moved.error.kind}`);
}

describe("pushes for an application sent", () => {
  it("lists an application Northstar sent, and claims it once", async () => {
    await submit("approved");
    const listed = await readAppliedToNotify(db, candidateId);
    const first = await claimAppliedNotification(db, candidateId, applicationId);
    const second = await claimAppliedNotification(db, candidateId, applicationId);
    expect([listed, first.kind, second.kind, await readAppliedToNotify(db, candidateId)]).toEqual([
      [{ applicationId }],
      "claimed",
      "already_claimed",
      [],
    ]);
  });

  it("lists a rule's submission too", async () => {
    await submit("auto");
    expect(await readAppliedToNotify(db, candidateId)).toEqual([{ applicationId }]);
  });

  it("never lists or claims Paul's own submission", async () => {
    await submit("handoff");
    expect([
      await readAppliedToNotify(db, candidateId),
      (await claimAppliedNotification(db, candidateId, applicationId)).kind,
    ]).toEqual([[], "not_found"]);
  });

  it("never lists or claims a submission older than the window", async () => {
    await submit("approved");
    // A day and a minute after the move, by the Gate's clock.
    await gateNow(new Date(SENT_AT.getTime() + 24 * 3_600_000 + 60_000));
    expect([
      await readAppliedToNotify(db, candidateId),
      (await claimAppliedNotification(db, candidateId, applicationId)).kind,
    ]).toEqual([[], "not_found"]);
  });

  it("never claims another candidate's application, or one that wasn't sent", async () => {
    await submit("approved");
    const other = await seedApplication(db, "submitting");
    expect([
      (await claimAppliedNotification(db, CandidateId.parse(other.candidateId), applicationId))
        .kind,
      (await claimAppliedNotification(db, candidateId, other.applicationId)).kind,
      (await claimAppliedNotification(db, candidateId, "not-a-uuid")).kind,
    ]).toEqual(["not_found", "not_found", "not_found"]);
  });

  it("records its push with its own feed line on the application", async () => {
    await submit("approved");
    const claim = await claimAppliedNotification(db, candidateId, applicationId);
    if (claim.kind !== "claimed") throw new Error("not claimed");
    await recordPushResult(db, {
      candidateId,
      notificationId: claim.notificationId,
      appliedApplicationId: applicationId,
      sent: 1,
      gone: 0,
      rejected: 0,
    });
    const [event] = await db
      .select({ aggregate: domainEvent.aggregate, reason: domainEvent.reason })
      .from(domainEvent)
      .where(eq(domainEvent.type, "push.sent"));
    expect(event).toEqual({
      aggregate: `application:${applicationId}`,
      reason: "Sent you a notification: Northstar sent an application",
    });
  });
});

const THREAD = "18c3f0a2b4d6e8aa";
let nextMessage = 1;
const messageId = () => `18c3f0a2b4d6e8${String(nextMessage++).padStart(2, "0")}`;

// A message the link step tied to the application, sorted as the given kind. Answers its
// classification's id.
async function sorted(
  kind: string,
  decision: "linked" | "queued" = "linked",
  opts: { receivedAt?: Date; decidedBy?: "rules" | "model" } = {},
): Promise<string> {
  const id = messageId();
  await recordMailLink(db, {
    candidateId,
    message: { id, threadId: THREAD, receivedAt: opts.receivedAt ?? SENT_AT },
    decision:
      decision === "linked"
        ? {
            kind: "linked",
            applicationId,
            step: "tag",
            senderVerified: true,
            verifiedBy: "company",
          }
        : { kind: "queued", reason: "no_match" },
  });
  const recorded = await recordMailClassification(db, {
    candidateId,
    gmailMessageId: id,
    result:
      opts.decidedBy === "model"
        ? { outcome: "classified", kind, stageSignal: "none", decidedBy: "model", promptVersion: 2 }
        : { outcome: "classified", kind, stageSignal: "none", decidedBy: "rules" },
  });
  if (!recorded.ok) throw new Error("not recorded");
  const [row] = await db
    .execute(sql`select id from mail_classification where gmail_message_id = ${id}`)
    .then((r) => (r as unknown as { rows: { id: string }[] }).rows);
  if (!row) throw new Error("no classification");
  return row.id;
}

describe("pushes for a company's reply", () => {
  it("lists each answer kind with what it is about, and claims it once", async () => {
    const interview = await sorted("interview_request");
    const rejection = await sorted("rejection");
    const listed = await readRepliesToNotify(db, candidateId);
    const first = await claimReplyNotification(db, candidateId, interview);
    const second = await claimReplyNotification(db, candidateId, interview);
    expect([listed, first.kind, second.kind, await readRepliesToNotify(db, candidateId)]).toEqual([
      [
        { replyId: interview, about: "interview" },
        { replyId: rejection, about: "other" },
      ],
      "claimed",
      "already_claimed",
      [{ replyId: rejection, about: "other" }],
    ]);
  });

  it("never lists or claims a confirmation or recruiter mail", async () => {
    const confirmation = await sorted("confirmation");
    const recruiter = await sorted("recruiter_inbound");
    expect([
      await readRepliesToNotify(db, candidateId),
      (await claimReplyNotification(db, candidateId, confirmation)).kind,
      (await claimReplyNotification(db, candidateId, recruiter)).kind,
    ]).toEqual([[], "not_found", "not_found"]);
  });

  it("lists an email Paul linked himself, and never one he dismissed or left queued", async () => {
    const queued = await sorted("offer", "queued");
    expect(await readRepliesToNotify(db, candidateId)).toEqual([]);
    const linked = await decideQueuedThread(db, {
      candidateId,
      gmailThreadId: THREAD,
      decision: { kind: "link", applicationId },
    });
    expect([linked.ok, await readRepliesToNotify(db, candidateId)]).toEqual([
      true,
      [{ replyId: queued, about: "offer" }],
    ]);
  });

  it("never lists or claims an email sorted before the window", async () => {
    const reply = await sorted("assessment");
    // Classified at the database's real time; the Gate's clock a day and more later.
    await gateNow(new Date(Date.now() + 25 * 3_600_000));
    expect([
      await readRepliesToNotify(db, candidateId),
      (await claimReplyNotification(db, candidateId, reply)).kind,
    ]).toEqual([[], "not_found"]);
  });

  it("never lists or claims an old email sorted only now", async () => {
    // Received three days before the Gate's clock: the first read after Gmail was connected.
    const old = await sorted("interview_request", "linked", {
      receivedAt: new Date(NOW.getTime() - 3 * 24 * 3_600_000),
    });
    expect([
      await readRepliesToNotify(db, candidateId),
      (await claimReplyNotification(db, candidateId, old)).kind,
    ]).toEqual([[], "not_found"]);
  });

  it("words an offer the model sorted as any answer, and only the rules' offer as an offer", async () => {
    const byRules = await sorted("offer");
    const byModel = await sorted("offer", "linked", { decidedBy: "model" });
    expect(await readRepliesToNotify(db, candidateId)).toEqual([
      { replyId: byRules, about: "offer" },
      { replyId: byModel, about: "other" },
    ]);
  });

  it("records its push with its own feed line on the sorted email", async () => {
    const reply = await sorted("scheduling");
    const claim = await claimReplyNotification(db, candidateId, reply);
    if (claim.kind !== "claimed") throw new Error("not claimed");
    await recordPushResult(db, {
      candidateId,
      notificationId: claim.notificationId,
      replyId: reply,
      sent: 0,
      gone: 0,
      rejected: 1,
    });
    const [event] = await db
      .select({ aggregate: domainEvent.aggregate, reason: domainEvent.reason })
      .from(domainEvent)
      .where(eq(domainEvent.type, "push.not_delivered"));
    expect(event).toEqual({
      aggregate: `mail_classification:${reply}`,
      reason: "Couldn't deliver a notification about a company writing back",
    });
  });
});

describe("the claim key (migration 0147)", () => {
  it("takes an applied or reply key and still refuses any other", async () => {
    const id = randomUUID();
    await db.insert(pushNotification).values({ candidateId, itemKey: appliedNotifyKey(id) });
    await db.insert(pushNotification).values({ candidateId, itemKey: replyNotifyKey(id) });
    const refused = await sqlState(
      db.insert(pushNotification).values({ candidateId, itemKey: `mail_rejection:${id}:notify` }),
    );
    expect(refused).toBe(CHECK_VIOLATION);
  });
});

it("waits for the candidate's evening before claiming a sent application once", async () => {
  const { claimEveningDigest } = await import("./application-digest.js");
  await submit("approved");
  expect(await claimEveningDigest(db, candidateId, "UTC")).toEqual([]);
  expect(await claimEveningDigest(db, candidateId, "Asia/Tokyo")).toMatchObject([
    { subject: { appliedApplicationId: applicationId } },
  ]);
  expect(await claimEveningDigest(db, candidateId, "Asia/Tokyo")).toEqual([]);
});
