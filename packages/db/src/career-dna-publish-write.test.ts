import { createHash, randomUUID } from "node:crypto";
import { CARD_CHOICES_OFF, CandidateId, type CardChoices } from "@northstar/domain";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { decideApprovals, undoDecision, withdrawApproval } from "./approval-write.js";
import {
  careerDnaLink,
  careerDnaLinkViews,
  careerDnaPublishRequest,
} from "./career-dna-publish-schema.js";
import {
  cardServing,
  countCardView,
  MAX_PUBLISHES_PER_DAY,
  PUBLISHED,
  publishCard,
  readCardRequestView,
  readCardStatus,
  readLiveCardView,
  requestCardPublish,
  revokeCardLink,
} from "./career-dna-publish-write.js";
import { careerDnaReport } from "./career-dna-schema.js";
import type { Db } from "./db.js";
import { setFeatureSetting } from "./feature-setting-write.js";
import { setKillSwitch } from "./kill-switch-write.js";
import { profileSource, role } from "./profile-schema.js";
import { candidate, domainEvent } from "./schema.js";
import { createTestDb, setGateClock } from "./test/pglite.js";

// The Publish Gateway's write path (NS-525, ADR-0081 items 2, 3, 7, 8, 10 and 11). Synthetic data:
// an invented employer and title.

const T0 = new Date("2026-12-18T12:00:00Z");
const AFTER_UNDO = new Date("2026-12-18T12:05:00Z");
const EMPLOYERS: CardChoices = { ...CARD_CHOICES_OFF, employers: true };

let db: Db;
let close: () => Promise<void>;
let candidateId: CandidateId;

const sha = (text: string) => createHash("sha256").update(text).digest("hex");

async function resume(employer: string): Promise<void> {
  const [source] = await db
    .insert(profileSource)
    .values({ candidateId, kind: "resume", fileName: "resume.pdf", textSha256: sha(employer) })
    .returning();
  if (!source) throw new Error("no source");
  await db.insert(role).values({
    candidateId,
    sourceId: source.id,
    employer,
    title: "Staff Engineer",
    startMonth: "2021-03",
    endMonth: null,
    isCurrent: true,
    position: 0,
  });
}

beforeEach(async () => {
  ({ db, close } = await createTestDb());
  const [c] = await db.insert(candidate).values({ displayName: "Test Candidate" }).returning();
  if (!c) throw new Error("no candidate");
  candidateId = CandidateId.parse(c.id);
  await db.insert(careerDnaReport).values({
    candidateId,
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
  });
  await resume("Globex");
  await setFeatureSetting(db, { candidateId, key: "share_card", value: true });
  await setGateClock(db, T0);
});
afterEach(() => close());

const request = (choices: CardChoices = CARD_CHOICES_OFF, clickKey: string = randomUUID()) =>
  requestCardPublish(db, { candidateId, choices, clickKey });

async function approved(choices: CardChoices = CARD_CHOICES_OFF): Promise<string> {
  const filed = await request(choices);
  if (!filed.ok) throw new Error(filed.error.kind);
  const decided = await decideApprovals(db, {
    candidateId,
    requestIds: [filed.value.requestId],
    decision: "approve",
  });
  const outcome = decided.ok ? decided.value[0]?.result : undefined;
  if (!outcome?.ok) throw new Error("not approved");
  await setGateClock(db, AFTER_UNDO);
  return outcome.value.decisionId;
}

async function published(): Promise<{ token: string; decisionId: string }> {
  const decisionId = await approved();
  const done = await publishCard(db, { candidateId, decisionId });
  if (!done.ok || done.value.kind !== "published") throw new Error("not published");
  return { token: done.value.token, decisionId };
}

const liveLinks = () =>
  db
    .select({ id: careerDnaLink.id, revokeReason: careerDnaLink.revokeReason })
    .from(careerDnaLink)
    .where(eq(careerDnaLink.candidateId, candidateId));

describe("asking to publish the card (NS-525)", () => {
  it("files nothing while the share card is off", async () => {
    await setFeatureSetting(db, { candidateId, key: "share_card", value: false });
    expect(await request()).toEqual({ ok: false, error: { kind: "Off" } });
  });

  it("files nothing while publishing is paused", async () => {
    await setKillSwitch(db, {
      candidateId,
      subsystem: "publish",
      enabled: false,
      actor: "user",
      reason: "Paused.",
    });
    expect(await request()).toEqual({ ok: false, error: { kind: "Paused" } });
  });

  it("stores the view built from storage, with only the fields Paul turned on", async () => {
    const filed = await request(EMPLOYERS);
    if (!filed.ok) throw new Error(filed.error.kind);
    const [row] = await db
      .select({ view: careerDnaPublishRequest.view })
      .from(careerDnaPublishRequest)
      .where(eq(careerDnaPublishRequest.requestId, filed.value.requestId));
    expect(row?.view.roles).toEqual([{ employer: "Globex" }]);
  });

  it("files nothing without a Career DNA report", async () => {
    await setGateClock(db, T0);
    const [c] = await db.insert(candidate).values({ displayName: "Test Candidate" }).returning();
    if (!c) throw new Error("no candidate");
    const other = CandidateId.parse(c.id);
    await setFeatureSetting(db, { candidateId: other, key: "share_card", value: true });
    const filed = await requestCardPublish(db, {
      candidateId: other,
      choices: CARD_CHOICES_OFF,
      clickKey: randomUUID(),
    });
    expect(filed).toEqual({ ok: false, error: { kind: "NoReport" } });
  });

  it("files nothing when the report can't be shown on a card", async () => {
    await db.insert(careerDnaReport).values({
      candidateId,
      version: 2,
      rubricVersion: 1,
      family: "software_engineering",
      dimensions: [
        { key: "salary", band: "high", points: 1, evidenceCount: 3, atomIds: [], storyIds: [] },
      ],
      archetypeLabel: null,
      archetypeDimensions: [],
      contentSha256: "c".repeat(64),
    });
    expect(await request()).toEqual({
      ok: false,
      error: { kind: "CantShow", refusal: "unknown_dimension" },
    });
  });

  it("files nothing for a click key that isn't the page's own", async () => {
    expect(await request(CARD_CHOICES_OFF, "not-a-uuid")).toEqual({
      ok: false,
      error: { kind: "BadClick" },
    });
  });

  it("files nothing new when one click sends a different card", async () => {
    const clickKey = randomUUID();
    await request(CARD_CHOICES_OFF, clickKey);
    expect(await request(EMPLOYERS, clickKey)).toEqual({
      ok: false,
      error: { kind: "AlreadyWaiting" },
    });
  });

  it("files one request for one click, however often it is sent", async () => {
    const clickKey = randomUUID();
    const first = await request(CARD_CHOICES_OFF, clickKey);
    const again = await request(CARD_CHOICES_OFF, clickKey);
    expect([
      first.ok && again.ok && first.value.requestId === again.value.requestId,
      again.ok && again.value.replayed,
    ]).toEqual([true, true]);
  });
});

describe("publishing the card (NS-525)", () => {
  it("waits for the approval's undo window", async () => {
    const filed = await request();
    if (!filed.ok) throw new Error(filed.error.kind);
    const decided = await decideApprovals(db, {
      candidateId,
      requestIds: [filed.value.requestId],
      decision: "approve",
    });
    const decisionId =
      decided.ok && decided.value[0]?.result.ok ? decided.value[0].result.value.decisionId : "";
    const done = await publishCard(db, { candidateId, decisionId });
    expect(done).toEqual({
      ok: false,
      error: {
        kind: "NotApproved",
        reason: "UndoWindowOpen",
        retryAt: new Date("2026-12-18T12:02:00Z"),
      },
    });
  });

  it("refuses an undone approval", async () => {
    const filed = await request();
    if (!filed.ok) throw new Error(filed.error.kind);
    const decided = await decideApprovals(db, {
      candidateId,
      requestIds: [filed.value.requestId],
      decision: "approve",
    });
    const decisionId =
      decided.ok && decided.value[0]?.result.ok ? decided.value[0].result.value.decisionId : "";
    await undoDecision(db, { candidateId, decisionId });
    await setGateClock(db, AFTER_UNDO);
    const done = await publishCard(db, { candidateId, decisionId });
    expect(done).toEqual({ ok: false, error: { kind: "NotApproved", reason: "Undone" } });
  });

  it("returns a token once and stores only its SHA-256", async () => {
    const { token } = await published();
    const [row] = await db.select({ tokenSha256: careerDnaLink.tokenSha256 }).from(careerDnaLink);
    expect([/^[A-Za-z0-9_-]{43}$/.test(token), row?.tokenSha256]).toEqual([true, sha(token)]);
  });

  it("puts the token in no event", async () => {
    const { token } = await published();
    const events = await db
      .select({ payload: domainEvent.payload, reason: domainEvent.reason })
      .from(domainEvent)
      .where(eq(domainEvent.candidateId, candidateId));
    const text = JSON.stringify(events);
    expect([text.includes(token), text.includes(sha(token))]).toEqual([false, false]);
  });

  it("serves the approved view for the token while it is live", async () => {
    const { token } = await published();
    expect((await readLiveCardView(db, sha(token)))?.archetype).toBe("The Builder");
  });

  it("makes no second link when the same approval publishes again", async () => {
    const { decisionId } = await published();
    const again = await publishCard(db, { candidateId, decisionId });
    expect([again, (await liveLinks()).length]).toEqual([
      { ok: true, value: { kind: "already", state: "published" } },
      1,
    ]);
  });

  it("replaces the live link when Paul publishes again", async () => {
    const first = await published();
    await setGateClock(db, T0);
    await published();
    const rows = await liveLinks();
    expect([
      rows.map((r) => r.revokeReason).sort(),
      await readLiveCardView(db, sha(first.token)),
    ]).toEqual([[null, "replaced"].sort(), null]);
  });

  it("refuses when the card no longer rebuilds to what Paul approved", async () => {
    const decisionId = await approved(EMPLOYERS);
    // A new resume import: its roles, and so the card, are different now.
    await db
      .update(profileSource)
      .set({ supersededAt: AFTER_UNDO })
      .where(eq(profileSource.candidateId, candidateId));
    await resume("Initech");
    expect(await publishCard(db, { candidateId, decisionId })).toEqual({
      ok: false,
      error: { kind: "Changed" },
    });
  });

  it("publishes at most ten links a day", async () => {
    for (let i = 0; i < MAX_PUBLISHES_PER_DAY; i++) {
      await db.insert(domainEvent).values({
        id: randomUUID(),
        candidateId,
        aggregate: `candidate:${candidateId}`,
        type: PUBLISHED,
        actor: "user",
        reason: "You published your Career DNA card",
        inputsSummary: "",
        payload: {},
        links: [],
        idempotencyKey: `career_dna:test:${i}`,
        occurredAt: T0,
      });
    }
    const decisionId = await approved();
    const done = await publishCard(db, { candidateId, decisionId });
    expect(done).toEqual({ ok: false, error: { kind: "DailyLimit" } });
  });

  it("counts the day by the Gate's clock, not the machine's", async () => {
    // Ten publishes on the machine's today, while the Gate's clock reads a later day.
    for (let i = 0; i < MAX_PUBLISHES_PER_DAY; i++) {
      await db.insert(domainEvent).values({
        id: randomUUID(),
        candidateId,
        aggregate: `candidate:${candidateId}`,
        type: PUBLISHED,
        actor: "user",
        reason: "You published your Career DNA card",
        inputsSummary: "",
        payload: {},
        links: [],
        idempotencyKey: `career_dna:test:${i}`,
        occurredAt: new Date(),
      });
    }
    await setGateClock(db, new Date("2030-01-05T12:00:00Z"));
    const filed = await request();
    if (!filed.ok) throw new Error(filed.error.kind);
    const decided = await decideApprovals(db, {
      candidateId,
      requestIds: [filed.value.requestId],
      decision: "approve",
    });
    const decisionId =
      decided.ok && decided.value[0]?.result.ok ? decided.value[0].result.value.decisionId : "";
    await setGateClock(db, new Date("2030-01-05T12:05:00Z"));
    const done = await publishCard(db, { candidateId, decisionId });
    expect(done.ok && done.value.kind).toBe("published");
  });

  it("answers a double click with one link and a replay", async () => {
    const decisionId = await approved();
    const [a, b] = await Promise.all([
      publishCard(db, { candidateId, decisionId }),
      publishCard(db, { candidateId, decisionId }),
    ]);
    const kinds = [a, b].map((r) => (r.ok ? r.value.kind : r.error.kind)).sort();
    expect([kinds, (await liveLinks()).length]).toEqual([["already", "published"], 1]);
  });

  it("records what was published: the link, the report version and the choices", async () => {
    await published();
    const [event] = await db
      .select({ payload: domainEvent.payload, actor: domainEvent.actor })
      .from(domainEvent)
      .where(eq(domainEvent.type, PUBLISHED));
    const [link] = await liveLinks();
    expect(event).toEqual({
      payload: { linkId: link?.id, reportVersion: 1, choices: CARD_CHOICES_OFF },
      actor: "user",
    });
  });
});

describe("revoking the link (NS-525)", () => {
  it("takes the link down at once", async () => {
    const { token } = await published();
    await revokeCardLink(db, { candidateId, reason: "by_you" });
    expect(await readLiveCardView(db, sha(token))).toBe(null);
  });

  it("works while the share card is off and publishing is paused", async () => {
    await published();
    await setKillSwitch(db, {
      candidateId,
      subsystem: "publish",
      enabled: false,
      actor: "user",
      reason: "Paused.",
    });
    expect(await revokeCardLink(db, { candidateId, reason: "by_you" })).toEqual({ revoked: true });
  });

  it("does nothing when no link is live", async () => {
    expect(await revokeCardLink(db, { candidateId, reason: "by_you" })).toEqual({
      revoked: false,
    });
  });

  it("records Paul's revoke with its reason", async () => {
    await published();
    const [link] = await liveLinks();
    await revokeCardLink(db, { candidateId, reason: "by_you" });
    const [event] = await db
      .select({ payload: domainEvent.payload })
      .from(domainEvent)
      .where(eq(domainEvent.type, "career_dna.revoked"));
    expect(event?.payload).toEqual({
      linkId: link?.id,
      reportVersion: 1,
      choices: CARD_CHOICES_OFF,
      reason: "by_you",
    });
  });

  it("happens when Paul turns the share card off", async () => {
    await published();
    await setFeatureSetting(db, { candidateId, key: "share_card", value: false });
    const [row] = await db
      .select({ revokeReason: careerDnaLink.revokeReason })
      .from(careerDnaLink)
      .where(eq(careerDnaLink.candidateId, candidateId));
    expect(row?.revokeReason).toBe("feature_off");
  });
});

describe("serving and counting (NS-525)", () => {
  it("counts a view of the live link", async () => {
    const { token } = await published();
    await countCardView(db, sha(token));
    const [row] = await db.select({ views: careerDnaLinkViews.views }).from(careerDnaLinkViews);
    expect(row?.views).toBe(1);
  });

  it("is not served while publishing is paused", async () => {
    const { token } = await published();
    await setKillSwitch(db, {
      candidateId,
      subsystem: "publish",
      enabled: false,
      actor: "user",
      reason: "Paused.",
    });
    expect(await cardServing(db, sha(token))).toBe(false);
  });

  it("is served while the share card is on and publishing runs", async () => {
    const { token } = await published();
    expect(await cardServing(db, sha(token))).toBe(true);
  });

  it("serves nothing for a token that was never published", async () => {
    expect([
      await cardServing(db, sha("unknown")),
      await readLiveCardView(db, sha("unknown")),
    ]).toEqual([false, null]);
  });
});

describe("the share panel's status (NS-525)", () => {
  it("names a request still waiting for Paul", async () => {
    const filed = await request();
    if (!filed.ok) throw new Error(filed.error.kind);
    expect(await readCardStatus(db, candidateId)).toEqual({
      live: null,
      ready: null,
      waiting: { requestId: filed.value.requestId },
    });
  });

  it("names an approval ready to publish, with when it can be", async () => {
    const decisionId = await approved();
    const status = await readCardStatus(db, candidateId);
    expect(status.ready).toEqual({
      decisionId,
      effectiveAt: new Date("2026-12-18T12:02:00Z"),
    });
  });

  it("puts an undone approval's request back to waiting, with nothing ready", async () => {
    const filed = await request();
    if (!filed.ok) throw new Error(filed.error.kind);
    const decided = await decideApprovals(db, {
      candidateId,
      requestIds: [filed.value.requestId],
      decision: "approve",
    });
    const decisionId =
      decided.ok && decided.value[0]?.result.ok ? decided.value[0].result.value.decisionId : "";
    await undoDecision(db, { candidateId, decisionId });
    expect(await readCardStatus(db, candidateId)).toEqual({
      live: null,
      ready: null,
      waiting: { requestId: filed.value.requestId },
    });
  });

  it("names nothing for a withdrawn request", async () => {
    const filed = await request();
    if (!filed.ok) throw new Error(filed.error.kind);
    const closed = await withdrawApproval(db, {
      candidateId,
      requestId: filed.value.requestId,
      by: "user",
    });
    if (!closed.ok) throw new Error(closed.error.kind);
    expect(await readCardStatus(db, candidateId)).toEqual({
      live: null,
      ready: null,
      waiting: null,
    });
  });

  it("names no approval ready once it has published", async () => {
    await published();
    expect(await readCardStatus(db, candidateId)).toEqual({
      live: { publishedAt: AFTER_UNDO, views: 0, outOfDate: false },
      ready: null,
      waiting: null,
    });
  });

  it("shows the live link's views and that it is current", async () => {
    const { token } = await published();
    await countCardView(db, sha(token));
    expect((await readCardStatus(db, candidateId)).live).toEqual({
      publishedAt: AFTER_UNDO,
      views: 1,
      outOfDate: false,
    });
  });

  it("says the live card is out of date once the report changes", async () => {
    await published();
    await db.insert(careerDnaReport).values({
      candidateId,
      version: 2,
      rubricVersion: 1,
      family: "software_engineering",
      dimensions: [
        {
          key: "engineering",
          band: "medium",
          points: 20,
          evidenceCount: 5,
          atomIds: [],
          storyIds: [],
        },
      ],
      archetypeLabel: "The Builder",
      archetypeDimensions: ["engineering"],
      contentSha256: "d".repeat(64),
    });
    expect((await readCardStatus(db, candidateId)).live?.outOfDate).toBe(true);
  });
});

describe("To approve's card preview (NS-525)", () => {
  it("gives exactly the stored view of Paul's own request", async () => {
    const filed = await request(EMPLOYERS);
    if (!filed.ok) throw new Error(filed.error.kind);
    expect((await readCardRequestView(db, candidateId, filed.value.requestId))?.roles).toEqual([
      { employer: "Globex" },
    ]);
  });

  it("gives nothing for another candidate's request", async () => {
    const filed = await request();
    if (!filed.ok) throw new Error(filed.error.kind);
    const [c] = await db.insert(candidate).values({ displayName: "Test Candidate" }).returning();
    if (!c) throw new Error("no candidate");
    expect(await readCardRequestView(db, CandidateId.parse(c.id), filed.value.requestId)).toBe(
      null,
    );
  });
});
