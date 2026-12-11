import { CandidateId, MAIL_MOVABLE_FROM } from "@northstar/domain";
import { trace } from "@opentelemetry/api";
import { and, eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Db } from "./db.js";
import { recordMailClassification } from "./mail-classification-write.js";
import { decideQueuedThread } from "./mail-link-decision-write.js";
import { recordMailLink } from "./mail-link-write.js";
import {
  decideMailStatusProposal,
  isUniqueViolation,
  mailStatusKeys,
  moveByMail,
  readMailStatusCandidates,
  readOpenStatusProposals,
  recordMailStatusProposal,
} from "./mail-status-write.js";
import { appendEvent } from "./resilience-event.js";
import { application, domainEvent } from "./schema.js";
import { createTestDb, seedApplication } from "./test/pglite.js";

// Emails that move a status (NS-321), on PGlite. Invented Gmail ids only.

const M1 = "18c3f0a2b4d6e901";
const M2 = "18c3f0a2b4d6e902";
const M3 = "18c3f0a2b4d6e903";
const SINCE = new Date(Date.UTC(2026, 10, 1));

let db: Db;
let close: () => Promise<void>;
let candidateId: CandidateId;
let applicationId: string;

// A verified sender is the company's own domain unless `by` says otherwise (NS-335).
async function linked(
  id: string,
  day: number,
  senderVerified: boolean,
  by: "company" | "ats" | null = senderVerified ? "company" : null,
) {
  await recordMailLink(db, {
    candidateId,
    message: { id, threadId: id, receivedAt: new Date(Date.UTC(2026, 10, day, 12)) },
    decision: { kind: "linked", applicationId, step: "tag", senderVerified, verifiedBy: by },
  });
}

async function queued(id: string, day: number) {
  await recordMailLink(db, {
    candidateId,
    message: { id, threadId: id, receivedAt: new Date(Date.UTC(2026, 10, day, 12)) },
    decision: { kind: "queued", reason: "no_match" },
  });
}

const classify = (id: string, kind: string) =>
  recordMailClassification(db, {
    candidateId,
    gmailMessageId: id,
    result: { outcome: "classified", kind, stageSignal: "none", decidedBy: "rules" },
  });

const read = () =>
  readMailStatusCandidates(db, candidateId, {
    since: SINCE,
    movable: MAIL_MOVABLE_FROM,
    limit: 25,
  });

// Stores a plain event under `key`, as another writer would, leaving the application as it is.
const storeKey = (key: string) =>
  db.transaction((tx) =>
    appendEvent(tx, trace.getTracer("test").startSpan("test"), {
      candidateId,
      aggregate: `application:${applicationId}`,
      type: "test.keyed",
      actor: "system",
      reason: "A test event",
      payload: {},
      idempotencyKey: key,
      at: new Date(Date.UTC(2026, 11, 1)),
    }),
  );

beforeEach(async () => {
  ({ db, close } = await createTestDb());
  const seeded = await seedApplication(db, "submitted");
  candidateId = CandidateId.parse(seeded.candidateId);
  applicationId = seeded.applicationId;
});
afterEach(() => close());

describe("readMailStatusCandidates", () => {
  // NS-428: mail that waited unsorted still counts once sorted, within LATE_SORT_EXTRA_DAYS more.
  it("gives an email sorted in the window though received before it, but never a very old one", async () => {
    const day = 86_400_000;
    const now = Date.now();
    const at = (daysAgo: number) => new Date(now - daysAgo * day);
    const link = (id: string, daysAgo: number) =>
      recordMailLink(db, {
        candidateId,
        message: { id, threadId: id, receivedAt: at(daysAgo) },
        decision: {
          kind: "linked",
          applicationId,
          step: "tag",
          senderVerified: true,
          verifiedBy: "company",
        },
      });
    await link(M1, 20);
    await link(M2, 70);
    // Both sorted now, long after they came.
    await classify(M1, "rejection");
    await classify(M2, "rejection");
    const rows = await readMailStatusCandidates(db, candidateId, {
      since: at(14),
      movable: MAIL_MOVABLE_FROM,
      limit: 25,
    });
    expect(rows.map((r) => r.gmailMessageId)).toEqual([M1]);
  });

  it("gives sorted emails about an application, oldest first, with how each was linked", async () => {
    await linked(M2, 3, true);
    await linked(M1, 2, false);
    await queued(M3, 4);
    await classify(M1, "confirmation");
    await classify(M2, "rejection");
    await classify(M3, "interview_request");
    await decideQueuedThread(db, {
      candidateId,
      gmailThreadId: M3,
      decision: { kind: "link", applicationId },
    });
    expect(
      (await read()).map((c) => [
        c.gmailMessageId,
        c.kind,
        c.source,
        c.verifiedBy,
        c.classifiedBy,
        c.status,
      ]),
    ).toEqual([
      [M1, "confirmation", "match", null, "rules", "submitted"],
      [M2, "rejection", "match", "company", "rules", "submitted"],
      [M3, "interview_request", "other", null, "rules", "submitted"],
    ]);
  });

  it("says which domain vouched, and none for a link stored without it (NS-335)", async () => {
    await linked(M1, 2, true, "ats");
    // A link stored before NS-335: verified, but with no record of who vouched.
    await recordMailLink(db, {
      candidateId,
      message: { id: M2, threadId: M2, receivedAt: new Date(Date.UTC(2026, 10, 3, 12)) },
      decision: { kind: "linked", applicationId, step: "tag", senderVerified: true },
    });
    await classify(M1, "rejection");
    await classify(M2, "rejection");
    expect((await read()).map((c) => [c.gmailMessageId, c.verifiedBy])).toEqual([
      [M1, "ats"],
      [M2, null],
    ]);
  });

  it("refuses to store who vouched for a sender that isn't verified", async () => {
    await expect(linked(M1, 2, false, "company")).rejects.toThrow();
  });

  it("leaves out kinds with no status, old mail, dismissed mail and mail already handled", async () => {
    await linked(M1, 2, true);
    await recordMailLink(db, {
      candidateId,
      // Old by receipt and too old to count when sorted late (NS-428: over LATE_SORT_EXTRA_DAYS).
      message: { id: M2, threadId: M2, receivedAt: new Date(Date.UTC(2026, 7, 1)) },
      decision: { kind: "linked", applicationId, step: "tag", senderVerified: true },
    });
    await queued(M3, 4);
    await classify(M1, "recruiter_inbound");
    await classify(M2, "rejection");
    await classify(M3, "rejection");
    await decideQueuedThread(db, { candidateId, gmailThreadId: M3, decision: { kind: "dismiss" } });
    expect(await read()).toEqual([]);
  });

  it("leaves out an email that can no longer move its application", async () => {
    await linked(M1, 2, true);
    await classify(M1, "rejection");
    await moveByMail(db, {
      candidateId,
      applicationId,
      gmailMessageId: M2,
      kind: "rejection",
      from: "submitted",
      to: "rejected",
      by: "system",
    });
    expect(await read()).toEqual([]);
  });

  it("leaves out an email whose move or dismissal key is stored, while its application can still move", async () => {
    await linked(M1, 2, true);
    await linked(M2, 3, true);
    await linked(M3, 4, true);
    await classify(M1, "interview_request");
    await classify(M2, "interview_request");
    await classify(M3, "interview_request");
    await storeKey(mailStatusKeys(M1).move);
    await storeKey(mailStatusKeys(M2).dismissal);
    expect((await read()).map((c) => c.gmailMessageId)).toEqual([M3]);
  });

  it("leaves out an email whose proposal is already stored", async () => {
    await linked(M1, 2, false);
    await classify(M1, "rejection");
    await recordMailStatusProposal(db, {
      candidateId,
      applicationId,
      gmailMessageId: M1,
      kind: "rejection",
      from: "submitted",
      to: "rejected",
      reason: "sender_not_verified",
    });
    expect(await read()).toEqual([]);
  });
});

describe("recordMailStatusProposal", () => {
  it("stores one proposal per email, with ids, the kind and statuses only", async () => {
    const input = {
      candidateId,
      applicationId,
      gmailMessageId: M1,
      kind: "rejection" as const,
      from: "submitted" as const,
      to: "rejected" as const,
      reason: "sender_not_verified" as const,
    };
    expect(await recordMailStatusProposal(db, input)).toEqual({
      ok: true,
      value: { recorded: true },
    });
    expect(await recordMailStatusProposal(db, input)).toEqual({
      ok: true,
      value: { recorded: false },
    });
    const rows = await db
      .select()
      .from(domainEvent)
      .where(eq(domainEvent.idempotencyKey, mailStatusKeys(M1).proposal));
    expect(rows.map((r) => [r.type, r.actor, r.payload])).toEqual([
      [
        "mail.status_proposed",
        "system",
        {
          applicationId,
          gmailMessageId: M1,
          kind: "rejection",
          from: "submitted",
          to: "rejected",
          reasonCode: "sender_not_verified",
        },
      ],
    ]);
  });

  it("refuses an application that isn't the candidate's", async () => {
    expect(
      await recordMailStatusProposal(db, {
        candidateId,
        applicationId: "00000000-0000-4000-8000-000000000000",
        gmailMessageId: M1,
        kind: "rejection",
        from: "submitted",
        to: "rejected",
        reason: "sender_not_verified",
      }),
    ).toEqual({ ok: false, error: { kind: "Invalid" } });
  });
});

describe("moveByMail", () => {
  it("moves the application once per email, with the email's kind and reason code", async () => {
    const input = {
      candidateId,
      applicationId,
      gmailMessageId: M1,
      kind: "rejection" as const,
      from: "submitted" as const,
      to: "rejected" as const,
      by: "system" as const,
    };
    const first = await moveByMail(db, input);
    const second = await moveByMail(db, input);
    expect([first.ok && first.value.replayed, second.ok && second.value.replayed]).toEqual([
      false,
      true,
    ]);
    const [app] = await db
      .select({ status: application.status })
      .from(application)
      .where(eq(application.id, applicationId));
    expect(app?.status).toBe("rejected");
    const events = await db
      .select()
      .from(domainEvent)
      .where(
        and(
          eq(domainEvent.candidateId, candidateId),
          eq(domainEvent.idempotencyKey, mailStatusKeys(M1).move),
        ),
      );
    expect(events.map((e) => [e.type, e.actor, e.payload])).toEqual([
      [
        "application.rejected",
        "system",
        { from: "submitted", to: "rejected", reasonCode: "mail_verified", mailKind: "rejection" },
      ],
    ]);
  });
});

describe("isUniqueViolation", () => {
  it("recognizes PGlite's error for a second event under the same key", async () => {
    await storeKey("test:same-key");
    let caught: unknown;
    try {
      await storeKey("test:same-key");
    } catch (error) {
      caught = error;
    }
    expect([
      caught !== undefined,
      isUniqueViolation(caught),
      isUniqueViolation(new Error("x")),
    ]).toEqual([true, true, false]);
  });
});

describe("Paul's confirm queue (slice 2)", () => {
  const propose = (id: string) =>
    recordMailStatusProposal(db, {
      candidateId,
      applicationId,
      gmailMessageId: id,
      kind: "rejection",
      from: "submitted",
      to: "rejected",
      reason: "sender_not_verified",
    });

  const statusNow = async () =>
    (
      await db
        .select({ status: application.status })
        .from(application)
        .where(eq(application.id, applicationId))
    )[0]?.status;

  it("lists an undecided proposal with its thread, the status now and where it would move", async () => {
    await linked(M1, 2, false);
    await propose(M1);
    expect(
      (await readOpenStatusProposals(db, candidateId)).map((p) => [
        p.gmailMessageId,
        p.gmailThreadId,
        p.applicationId,
        p.kind,
        p.status,
        p.to,
        p.reason,
      ]),
    ).toEqual([
      [M1, M1, applicationId, "rejection", "submitted", "rejected", "sender_not_verified"],
    ]);
  });

  it("lists a proposal only the job site's mail domain vouched for, with that reason (NS-335)", async () => {
    await linked(M1, 2, true, "ats");
    await recordMailStatusProposal(db, {
      candidateId,
      applicationId,
      gmailMessageId: M1,
      kind: "rejection",
      from: "submitted",
      to: "rejected",
      reason: "sender_is_job_site",
    });
    expect(
      (await readOpenStatusProposals(db, candidateId)).map((p) => [p.gmailMessageId, p.reason]),
    ).toEqual([[M1, "sender_is_job_site"]]);
  });

  it("a confirm moves the application once, by Paul, and the proposal leaves the queue", async () => {
    await linked(M1, 2, false);
    await propose(M1);
    const first = await decideMailStatusProposal(db, {
      candidateId,
      gmailMessageId: M1,
      decision: "confirm",
      seenStatus: "submitted",
    });
    const second = await decideMailStatusProposal(db, {
      candidateId,
      gmailMessageId: M1,
      decision: "confirm",
      seenStatus: "submitted",
    });
    const [move] = await db
      .select()
      .from(domainEvent)
      .where(eq(domainEvent.idempotencyKey, mailStatusKeys(M1).move));
    expect([
      first,
      second,
      await statusNow(),
      move?.actor,
      (move?.payload as { reasonCode?: string } | undefined)?.reasonCode,
      await readOpenStatusProposals(db, candidateId),
    ]).toEqual([
      { ok: true, value: { decision: "confirm" } },
      { ok: false, error: { kind: "AlreadyDecided" } },
      "rejected",
      "user",
      "mail_confirmed",
      [],
    ]);
  });

  it("a dismiss moves nothing, leaves the queue, and a later confirm is refused", async () => {
    await linked(M1, 2, false);
    await propose(M1);
    const dismissed = await decideMailStatusProposal(db, {
      candidateId,
      gmailMessageId: M1,
      decision: "dismiss",
    });
    const confirmed = await decideMailStatusProposal(db, {
      candidateId,
      gmailMessageId: M1,
      decision: "confirm",
      seenStatus: "submitted",
    });
    expect([
      dismissed,
      confirmed,
      await statusNow(),
      await readOpenStatusProposals(db, candidateId),
    ]).toEqual([
      { ok: true, value: { decision: "dismiss" } },
      { ok: false, error: { kind: "AlreadyDecided" } },
      "submitted",
      [],
    ]);
  });

  it("a proposal whose application moved on leaves the queue, and confirming it is refused", async () => {
    await linked(M1, 2, false);
    await propose(M1);
    await moveByMail(db, {
      candidateId,
      applicationId,
      gmailMessageId: M2,
      kind: "rejection",
      from: "submitted",
      to: "rejected",
      by: "system",
    });
    expect([
      await readOpenStatusProposals(db, candidateId),
      await decideMailStatusProposal(db, {
        candidateId,
        gmailMessageId: M1,
        decision: "confirm",
        seenStatus: "submitted",
      }),
    ]).toEqual([[], { ok: false, error: { kind: "NoLongerApplies" } }]);
  });

  it("a proposal whose application moved on stays listed with where it stands now, and a confirm made against the old status is refused", async () => {
    await linked(M1, 2, false);
    await propose(M1);
    // A verified interview invite moves it on; a rejection is still a legal move from there.
    await moveByMail(db, {
      candidateId,
      applicationId,
      gmailMessageId: M2,
      kind: "interview_request",
      from: "submitted",
      to: "in_process",
      by: "system",
    });
    const listed = (await readOpenStatusProposals(db, candidateId)).map((p) => [
      p.gmailMessageId,
      p.filedStatus,
      p.status,
      p.to,
    ]);
    expect([
      listed,
      await decideMailStatusProposal(db, {
        candidateId,
        gmailMessageId: M1,
        decision: "confirm",
        seenStatus: "submitted",
      }),
      await statusNow(),
    ]).toEqual([
      [[M1, "submitted", "in_process", "rejected"]],
      { ok: false, error: { kind: "NoLongerApplies" } },
      "in_process",
    ]);
  });

  it("a confirm with no status seen moves nothing", async () => {
    await linked(M1, 2, false);
    await propose(M1);
    expect([
      await decideMailStatusProposal(db, { candidateId, gmailMessageId: M1, decision: "confirm" }),
      await statusNow(),
    ]).toEqual([{ ok: false, error: { kind: "NoLongerApplies" } }, "submitted"]);
  });

  it("refuses an email with no proposal", async () => {
    expect(
      await decideMailStatusProposal(db, { candidateId, gmailMessageId: M3, decision: "dismiss" }),
    ).toEqual({ ok: false, error: { kind: "NotFound" } });
  });
});
