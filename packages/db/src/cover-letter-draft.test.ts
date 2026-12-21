import { CandidateId } from "@northstar/domain";
import { and, eq, sql } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  COVER_LETTER_DRAFTED,
  readCoverLetterTarget,
  readDraftedCoverLetterSha,
  readDraftedCoverLetterShas,
  saveDraftedCoverLetter,
} from "./cover-letter-draft-write.js";
import type { Db } from "./db.js";
import { domainEvent } from "./schema.js";
import { createTestDb, seedApplication } from "./test/pglite.js";

// Cover letters Northstar drafted (NS-390 slice 3). Synthetic PDF bytes and a synthetic letter.

let db: Db;
let close: () => Promise<void>;
let candidateId: CandidateId;
let applicationId: string;

beforeEach(async () => {
  ({ db, close } = await createTestDb());
  const seeded = await seedApplication(db, "queued");
  candidateId = CandidateId.parse(seeded.candidateId);
  applicationId = seeded.applicationId;
});

afterEach(async () => {
  await close();
});

const pdf = (text: string) => new TextEncoder().encode(`%PDF-1.7 ${text}`);

const letter = (over: Partial<Parameters<typeof saveDraftedCoverLetter>[1]> = {}) => ({
  candidateId,
  applicationId,
  draft: { paragraphs: [], followUps: [] },
  letterText: "Dear hiring team,\n\nI am applying for this role.",
  evidenceIds: ["story-1"],
  promptVersion: "v1",
  pdf: pdf("first letter"),
  ...over,
});

describe("saveDraftedCoverLetter", () => {
  it("stores the letter and its PDF and reads its hash back", async () => {
    const saved = await saveDraftedCoverLetter(db, letter());
    expect(saved.saved).toBe(true);
    expect(await readDraftedCoverLetterSha(db, candidateId, applicationId)).toBe(saved.sha256);
  });

  it("stores one letter per application: a second save keeps the first", async () => {
    const first = await saveDraftedCoverLetter(db, letter());
    const second = await saveDraftedCoverLetter(db, letter({ pdf: pdf("another letter") }));
    expect(second).toEqual({ saved: false, sha256: first.sha256 });
  });

  it("records one cover_letter.drafted event with ids only", async () => {
    await saveDraftedCoverLetter(db, letter());
    await saveDraftedCoverLetter(db, letter());
    const events = await db
      .select({ payload: domainEvent.payload, reason: domainEvent.reason })
      .from(domainEvent)
      .where(and(eq(domainEvent.type, COVER_LETTER_DRAFTED)));
    expect(events).toHaveLength(1);
    expect(Object.keys(events[0]?.payload as object).sort()).toEqual([
      "applicationId",
      "coverLetterId",
    ]);
    expect(events[0]?.reason).not.toContain("applying");
  });

  it("refuses another candidate's application", async () => {
    const other = await seedApplication(db, "queued");
    await expect(
      saveDraftedCoverLetter(db, letter({ candidateId: CandidateId.parse(other.candidateId) })),
    ).rejects.toThrow("cover_letter.save failed");
  });

  it("refuses a letter text with a control character", async () => {
    await expect(
      saveDraftedCoverLetter(db, letter({ letterText: "Dear hiring team,\u0007" })),
    ).rejects.toThrow("cover_letter.save failed");
  });

  it("never lets a stored letter be changed", async () => {
    await saveDraftedCoverLetter(db, letter());
    await expect(
      db.execute(sql`update cover_letter set letter_text = 'changed'`),
    ).rejects.toThrow();
  });
});

describe("readDraftedCoverLetterShas", () => {
  it("gives each application's drafted letter, the candidate's own only", async () => {
    const saved = await saveDraftedCoverLetter(db, letter());
    const other = await seedApplication(db, "queued");
    const map = await readDraftedCoverLetterShas(db, candidateId, [
      applicationId,
      other.applicationId,
    ]);
    expect([...map]).toEqual([[applicationId, saved.sha256]]);
  });
});

describe("readCoverLetterTarget", () => {
  it("gives the job's title and requirement lines for the candidate's own application", async () => {
    expect(await readCoverLetterTarget(db, candidateId, applicationId)).toEqual({
      title: "Backend Engineer",
      requirements: [],
      description: null,
    });
    const other = await seedApplication(db, "queued");
    expect(await readCoverLetterTarget(db, candidateId, other.applicationId)).toBeNull();
  });
});

it("offers after two distinct applications and records Not now only once", async () => {
  const { offerCoverLetter, dismissCoverLetterOffer } = await import("./cover-letter-write.js");
  await saveDraftedCoverLetter(db, letter());
  expect(await offerCoverLetter(db, candidateId)).toBe(false);
  const { packageFixture } = await import("./test/package-fixture.js");
  const fx = await packageFixture(db, candidateId, { now: new Date() });
  await saveDraftedCoverLetter(db, letter({ applicationId: fx.applicationId }));
  expect(await offerCoverLetter(db, candidateId)).toBe(true);
  await dismissCoverLetterOffer(db, candidateId);
  await dismissCoverLetterOffer(db, candidateId);
  expect(await offerCoverLetter(db, candidateId)).toBe(false);
  expect(
    await db
      .select({ actor: domainEvent.actor })
      .from(domainEvent)
      .where(eq(domainEvent.type, "profile.cover_letter_offer_dismissed")),
  ).toEqual([{ actor: "user" }]);
});
