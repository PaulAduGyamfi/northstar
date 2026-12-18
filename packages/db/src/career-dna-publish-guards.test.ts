import { randomUUID } from "node:crypto";
import {
  buildCardView,
  CARD_CHOICES_OFF,
  CandidateId,
  type CardView,
  cardViewSha256,
} from "@northstar/domain";
import { eq, sql } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { approvalRequest } from "./approval-schema.js";
import { decideApprovals, undoDecision, withdrawApproval } from "./approval-write.js";
import {
  careerDnaLink,
  careerDnaLinkViews,
  careerDnaPublishRequest,
} from "./career-dna-publish-schema.js";
import { careerDnaReport } from "./career-dna-schema.js";
import type { Db } from "./db.js";
import { featureSetting } from "./feature-setting-schema.js";
import { killSwitch } from "./resilience-schema.js";
import { candidate } from "./schema.js";
import { createTestDb, setGateClock, sqlState } from "./test/pglite.js";

// The Career DNA share card's database guards (NS-525, migration 0189, ADR-0081 items 2, 8 and 9).
// The write path (career-dna-publish-write.ts) comes in the next part; these hold without it.

const CHECK_VIOLATION = "23514";
const UNIQUE_VIOLATION = "23505";
const RESTRICT_VIOLATION = "23001";
const T0 = new Date("2026-12-18T12:00:00Z");
const AFTER_UNDO = new Date("2026-12-18T12:05:00Z");
const LATER = new Date("2026-12-18T12:10:00Z");

let db: Db;
let close: () => Promise<void>;
let candidateId: CandidateId;
let reportId: string;

const built = buildCardView(
  {
    report: {
      createdAt: T0,
      archetypeLabel: "The Builder",
      dimensions: [{ key: "engineering", band: "high", points: 40, evidenceCount: 8 }],
    },
    roles: [],
  },
  CARD_CHOICES_OFF,
);
if (!built.ok) throw new Error("no view");
const VIEW: CardView = built.view;
const HASH = cardViewSha256(VIEW);
const token = (c: string) => c.repeat(64);

async function newCandidate(): Promise<{ id: CandidateId; report: string }> {
  const [c] = await db.insert(candidate).values({ displayName: "Test Candidate" }).returning();
  if (!c) throw new Error("no candidate");
  const [r] = await db
    .insert(careerDnaReport)
    .values({
      candidateId: c.id,
      version: 1,
      rubricVersion: 1,
      family: "software_engineering",
      dimensions: [
        {
          key: "engineering",
          band: "high",
          points: 40,
          evidenceCount: 8,
          atomIds: [],
          storyIds: [],
        },
      ],
      archetypeLabel: "The Builder",
      archetypeDimensions: ["engineering"],
      contentSha256: "b".repeat(64),
    })
    .returning();
  if (!r) throw new Error("no report");
  return { id: CandidateId.parse(c.id), report: r.id };
}

beforeEach(async () => {
  ({ db, close } = await createTestDb());
  ({ id: candidateId, report: reportId } = await newCandidate());
  await setGateClock(db, T0);
});
afterEach(() => close());

// A Gate request row as Paul's own click files it (ADR-0081 item 2: as `user`). Part 2b's
// `requestCardPublish` files it the same way, with the view row in the same transaction.
async function requestRow(actor = "user"): Promise<string> {
  const [row] = await db
    .insert(approvalRequest)
    .values({
      candidateId,
      kind: "career_dna_publish",
      subject: `career_dna:${randomUUID()}`,
      contentSha256: HASH,
      facts: null,
      actor,
      idempotencyKey: `career_dna:${randomUUID()}`,
      requestedAt: T0,
    })
    .returning();
  if (!row) throw new Error("no request");
  return row.id;
}

const viewRow = (requestId: string, report = reportId) =>
  db.insert(careerDnaPublishRequest).values({
    candidateId,
    requestId,
    reportId: report,
    reportVersion: 1,
    choices: CARD_CHOICES_OFF,
    view: VIEW,
    contentSha256: HASH,
  });

async function fileRequest(actor = "user"): Promise<string> {
  const requestId = await requestRow(actor);
  await viewRow(requestId);
  return requestId;
}

async function decide(requestId: string, decision: "approve" | "reject" = "approve") {
  const decided = await decideApprovals(db, {
    candidateId,
    requestIds: [requestId],
    decision,
    ...(decision === "reject" ? { reason: "Not now." } : {}),
  });
  const outcome = decided.ok ? decided.value[0] : undefined;
  if (!outcome?.result.ok) throw new Error("not decided");
  return outcome.result.value.decisionId;
}

const link = (
  requestId: string,
  decisionId: string,
  over: Partial<typeof careerDnaLink.$inferInsert> = {},
) =>
  db.insert(careerDnaLink).values({
    candidateId,
    decisionId,
    requestId,
    tokenSha256: token("a"),
    reportVersion: 1,
    choices: CARD_CHOICES_OFF,
    view: VIEW,
    contentSha256: HASH,
    ...over,
  });

// A request Paul approved, past its undo window.
async function approved(): Promise<{ requestId: string; decisionId: string }> {
  const requestId = await fileRequest();
  const decisionId = await decide(requestId);
  await setGateClock(db, AFTER_UNDO);
  return { requestId, decisionId };
}

const revokeBy = (where: ReturnType<typeof eq>, reason: "by_you" | "replaced" = "by_you") =>
  db.update(careerDnaLink).set({ revokedAt: AFTER_UNDO, revokeReason: reason }).where(where);

describe("publishing a link (migration 0189)", () => {
  it("takes Paul's live approval of exactly the stored view, past its undo window", async () => {
    const { requestId, decisionId } = await approved();
    expect(await sqlState(link(requestId, decisionId))).toBe(null);
  });

  it("refuses while the approval's undo window is open", async () => {
    const requestId = await fileRequest();
    const decisionId = await decide(requestId);
    expect(await sqlState(link(requestId, decisionId))).toBe(CHECK_VIOLATION);
  });

  it("refuses a request a system or agent filed, not Paul", async () => {
    const requestId = await fileRequest("system");
    const decisionId = await decide(requestId);
    await setGateClock(db, AFTER_UNDO);
    expect(await sqlState(link(requestId, decisionId))).toBe(CHECK_VIOLATION);
  });

  it("refuses a rejection", async () => {
    const requestId = await fileRequest();
    const decisionId = await decide(requestId, "reject");
    await setGateClock(db, AFTER_UNDO);
    expect(await sqlState(link(requestId, decisionId))).toBe(CHECK_VIOLATION);
  });

  it("refuses an undone approval", async () => {
    const requestId = await fileRequest();
    const decisionId = await decide(requestId);
    await undoDecision(db, { candidateId, decisionId });
    await setGateClock(db, AFTER_UNDO);
    expect(await sqlState(link(requestId, decisionId))).toBe(CHECK_VIOLATION);
  });

  it("refuses an approval of a request Paul then withdrew", async () => {
    const { requestId, decisionId } = await approved();
    const withdrawn = await withdrawApproval(db, { candidateId, requestId, by: "user" });
    if (!withdrawn.ok) throw new Error(withdrawn.error.kind);
    expect(await sqlState(link(requestId, decisionId))).toBe(CHECK_VIOLATION);
  });

  it("refuses one request's approval used for another request", async () => {
    const first = await approved();
    const second = await fileRequest();
    expect(await sqlState(link(second, first.decisionId))).toBe(CHECK_VIOLATION);
  });

  it("refuses a view other than the one approved", async () => {
    const { requestId, decisionId } = await approved();
    const view = { ...VIEW, dimensions: [{ name: "Engineering", band: "low" as const }] };
    expect(await sqlState(link(requestId, decisionId, { view }))).toBe(CHECK_VIOLATION);
  });

  it("refuses choices other than the ones approved", async () => {
    const { requestId, decisionId } = await approved();
    const choices = { ...CARD_CHOICES_OFF, employers: true };
    expect(await sqlState(link(requestId, decisionId, { choices }))).toBe(CHECK_VIOLATION);
  });

  it("refuses a report version other than the one pinned", async () => {
    const { requestId, decisionId } = await approved();
    expect(await sqlState(link(requestId, decisionId, { reportVersion: 2 }))).toBe(CHECK_VIOLATION);
  });

  it("refuses a link that arrives already revoked", async () => {
    const { requestId, decisionId } = await approved();
    expect(
      await sqlState(link(requestId, decisionId, { revokedAt: T0, revokeReason: "by_you" })),
    ).toBe(CHECK_VIOLATION);
  });

  it("stamps the publish time from the Gate's clock, never the caller's", async () => {
    const { requestId, decisionId } = await approved();
    const [row] = await link(requestId, decisionId, {
      publishedAt: new Date("2030-01-01T00:00:00Z"),
    }).returning();
    expect(row?.publishedAt).toEqual(AFTER_UNDO);
  });

  it("keeps one live link per candidate", async () => {
    const first = await approved();
    await link(first.requestId, first.decisionId);
    const second = await fileRequest();
    const secondDecision = await decide(second);
    await setGateClock(db, LATER);
    expect(await sqlState(link(second, secondDecision, { tokenSha256: token("c") }))).toBe(
      UNIQUE_VIOLATION,
    );
  });

  it("keeps one link per approval", async () => {
    const { requestId, decisionId } = await approved();
    await link(requestId, decisionId);
    await revokeBy(eq(careerDnaLink.decisionId, decisionId));
    expect(await sqlState(link(requestId, decisionId, { tokenSha256: token("d") }))).toBe(
      UNIQUE_VIOLATION,
    );
  });

  it("lets a new link go live once the old one is revoked", async () => {
    const first = await approved();
    await link(first.requestId, first.decisionId);
    await revokeBy(eq(careerDnaLink.decisionId, first.decisionId), "replaced");
    const second = await fileRequest();
    const secondDecision = await decide(second);
    await setGateClock(db, LATER);
    expect(await sqlState(link(second, secondDecision, { tokenSha256: token("e") }))).toBe(null);
  });
});

describe("a published link (migration 0189)", () => {
  async function published(): Promise<string> {
    const { requestId, decisionId } = await approved();
    const [row] = await link(requestId, decisionId).returning();
    if (!row) throw new Error("no link");
    return row.id;
  }
  const revoke = (id: string, at = AFTER_UNDO) =>
    db
      .update(careerDnaLink)
      .set({ revokedAt: at, revokeReason: "by_you" })
      .where(eq(careerDnaLink.id, id))
      .returning();
  const change = (id: string, set: Partial<typeof careerDnaLink.$inferInsert>) =>
    sqlState(db.update(careerDnaLink).set(set).where(eq(careerDnaLink.id, id)));

  it("can be revoked", async () => {
    const id = await published();
    expect(await sqlState(revoke(id))).toBe(null);
  });

  it("is revoked at the Gate's time, never the caller's", async () => {
    const id = await published();
    const [row] = await revoke(id, new Date("2030-01-01T00:00:00Z"));
    expect(row?.revokedAt).toEqual(AFTER_UNDO);
  });

  it("never changes once revoked", async () => {
    const id = await published();
    await revoke(id);
    expect(await sqlState(revoke(id))).toBe(CHECK_VIOLATION);
  });

  it("never changes its token", async () => {
    const id = await published();
    expect(await change(id, { tokenSha256: token("f") })).toBe(CHECK_VIOLATION);
  });

  it("never changes its view", async () => {
    const id = await published();
    expect(await change(id, { view: { ...VIEW, archetype: null } })).toBe(CHECK_VIOLATION);
  });

  it("never changes its decision", async () => {
    const id = await published();
    expect(await change(id, { decisionId: randomUUID() })).toBe(CHECK_VIOLATION);
  });

  it("is never deleted", async () => {
    const id = await published();
    expect(await sqlState(db.delete(careerDnaLink).where(eq(careerDnaLink.id, id)))).toBe(
      CHECK_VIOLATION,
    );
  });

  it("is never truncated", async () => {
    await published();
    expect(await sqlState(db.execute(sql`truncate career_dna_link cascade`))).toBe(CHECK_VIOLATION);
  });
});

describe("a link's view count (migration 0189)", () => {
  async function linkId(): Promise<string> {
    const { requestId, decisionId } = await approved();
    const [row] = await link(requestId, decisionId).returning();
    if (!row) throw new Error("no link");
    return row.id;
  }
  async function counted(): Promise<string> {
    const id = await linkId();
    await db.insert(careerDnaLinkViews).values({ linkId: id, candidateId });
    return id;
  }
  const set = (id: string, views: number) =>
    sqlState(db.update(careerDnaLinkViews).set({ views }).where(eq(careerDnaLinkViews.linkId, id)));

  it("goes up", async () => {
    const id = await counted();
    expect(await set(id, 1)).toBe(null);
  });

  it("never goes down", async () => {
    const id = await counted();
    await set(id, 3);
    expect(await set(id, 2)).toBe(CHECK_VIOLATION);
  });

  it("starts at 0", async () => {
    const id = await linkId();
    const start = db.insert(careerDnaLinkViews).values({ linkId: id, candidateId, views: 9 });
    expect(await sqlState(start)).toBe(CHECK_VIOLATION);
  });

  it("is never deleted", async () => {
    const id = await counted();
    const drop = db.delete(careerDnaLinkViews).where(eq(careerDnaLinkViews.linkId, id));
    expect(await sqlState(drop)).toBe(CHECK_VIOLATION);
  });
});

describe("a publish request's stored view (migration 0189)", () => {
  it("is never changed", async () => {
    const requestId = await fileRequest();
    const update = db
      .update(careerDnaPublishRequest)
      .set({ view: { ...VIEW, archetype: null } })
      .where(eq(careerDnaPublishRequest.requestId, requestId));
    expect(await sqlState(update)).toBe(RESTRICT_VIOLATION);
  });

  it("is never deleted", async () => {
    const requestId = await fileRequest();
    const drop = db
      .delete(careerDnaPublishRequest)
      .where(eq(careerDnaPublishRequest.requestId, requestId));
    expect(await sqlState(drop)).toBe(RESTRICT_VIOLATION);
  });

  it("pins only the candidate's own report", async () => {
    const other = await newCandidate();
    const requestId = await requestRow();
    expect(await sqlState(viewRow(requestId, other.report))).toBe(CHECK_VIOLATION);
  });
});

describe("the share card's settings (migration 0189)", () => {
  it("stores the share_card setting", async () => {
    const row = db.insert(featureSetting).values({ candidateId, key: "share_card", value: "on" });
    expect(await sqlState(row)).toBe(null);
  });

  it("stores the publish switch", async () => {
    const row = db.insert(killSwitch).values({
      candidateId,
      subsystem: "publish",
      enabled: false,
      actor: "user",
      reason: "Paused.",
    });
    expect(await sqlState(row)).toBe(null);
  });
});
