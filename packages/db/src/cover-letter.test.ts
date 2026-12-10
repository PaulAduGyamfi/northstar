import { createHash, randomUUID } from "node:crypto";
import { CandidateId } from "@northstar/domain";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  COVER_LETTER_REMOVED,
  COVER_LETTER_SET,
  readCoverLetter,
  removeCoverLetter,
  setCoverLetter,
} from "./cover-letter-write.js";
import type { Db } from "./db.js";
import { readStoredFile } from "./file-write.js";
import { domainEvent } from "./schema.js";
import { createTestDb, seedApplication } from "./test/pglite.js";

// Paul's own cover letter (NS-390 slice 2a). Synthetic PDF bytes only.

let db: Db;
let close: () => Promise<void>;
let candidateId: CandidateId;

beforeEach(async () => {
  ({ db, close } = await createTestDb());
  candidateId = CandidateId.parse((await seedApplication(db, "discovered")).candidateId);
});

afterEach(async () => {
  await close();
});

const pdf = (body: string) => new TextEncoder().encode(`%PDF-1.7\n${body}\n%%EOF\n`);
const sha = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");
const LETTER = pdf("first letter");
const OTHER = pdf("second letter");

const events = () =>
  db
    .select({ type: domainEvent.type, payload: domainEvent.payload, reason: domainEvent.reason })
    .from(domainEvent)
    .where(eq(domainEvent.candidateId, candidateId))
    .orderBy(domainEvent.position)
    .then((rows) => rows.filter((r) => r.type.startsWith("profile.cover_letter")));

describe("setCoverLetter and readCoverLetter", () => {
  it("reads no letter before Paul adds one", async () => {
    expect(await readCoverLetter(db, candidateId)).toBeNull();
  });

  it("stores the PDF and makes it the current letter", async () => {
    const result = await setCoverLetter(db, { candidateId, bytes: LETTER });
    const current = await readCoverLetter(db, candidateId);
    const stored = await readStoredFile(db, candidateId, sha(LETTER));
    expect([result, current?.sha256, current?.byteSize, stored]).toEqual([
      { saved: true, sha256: sha(LETTER) },
      sha(LETTER),
      LETTER.byteLength,
      LETTER,
    ]);
  });

  it("records the hash and size only, with fixed words for the feed", async () => {
    await setCoverLetter(db, { candidateId, bytes: LETTER });
    expect(await events()).toEqual([
      {
        type: COVER_LETTER_SET,
        payload: { sha256: sha(LETTER), byteSize: LETTER.byteLength },
        reason: "You added your cover letter",
      },
    ]);
  });

  it("stores nothing new when the same letter is added again", async () => {
    await setCoverLetter(db, { candidateId, bytes: LETTER });
    const again = await setCoverLetter(db, { candidateId, bytes: LETTER });
    expect([again, (await events()).length]).toEqual([{ saved: false, sha256: sha(LETTER) }, 1]);
  });

  it("makes the newest letter current", async () => {
    await setCoverLetter(db, { candidateId, bytes: LETTER });
    await setCoverLetter(db, { candidateId, bytes: OTHER });
    expect((await readCoverLetter(db, candidateId))?.sha256).toBe(sha(OTHER));
  });

  it("refuses bytes that aren't a PDF the database accepts, storing nothing", async () => {
    await expect(setCoverLetter(db, { candidateId, bytes: new Uint8Array(0) })).rejects.toThrow(
      "profile.cover_letter_set failed",
    );
    expect([await readCoverLetter(db, candidateId), (await events()).length]).toEqual([null, 0]);
  });

  it("never reads another candidate's letter", async () => {
    const other = CandidateId.parse((await seedApplication(db, "discovered")).candidateId);
    await setCoverLetter(db, { candidateId: other, bytes: LETTER });
    expect(await readCoverLetter(db, candidateId)).toBeNull();
  });

  it("ignores an event of the same type that this file didn't write", async () => {
    await setCoverLetter(db, { candidateId, bytes: LETTER });
    await db.insert(domainEvent).values({
      id: randomUUID(),
      candidateId,
      aggregate: "job:not-a-candidate",
      type: COVER_LETTER_SET,
      actor: "system",
      reason: "x",
      inputsSummary: "",
      payload: { sha256: sha(OTHER), byteSize: OTHER.byteLength },
      links: [],
      traceId: null,
      idempotencyKey: `other:${randomUUID()}`,
      occurredAt: new Date(),
    });
    expect((await readCoverLetter(db, candidateId))?.sha256).toBe(sha(LETTER));
  });
});

describe("removeCoverLetter", () => {
  it("stops using the letter but keeps its file for packages already filed", async () => {
    await setCoverLetter(db, { candidateId, bytes: LETTER });
    const removed = await removeCoverLetter(db, { candidateId });
    expect([
      removed,
      await readCoverLetter(db, candidateId),
      await readStoredFile(db, candidateId, sha(LETTER)),
    ]).toEqual([{ removed: true }, null, LETTER]);
  });

  it("stores nothing when there is no letter to remove", async () => {
    expect([await removeCoverLetter(db, { candidateId }), (await events()).length]).toEqual([
      { removed: false },
      0,
    ]);
  });

  it("lets the same letter be added again after it was removed", async () => {
    await setCoverLetter(db, { candidateId, bytes: LETTER });
    await removeCoverLetter(db, { candidateId });
    const again = await setCoverLetter(db, { candidateId, bytes: LETTER });
    const types = (await events()).map((e) => e.type);
    expect([again.saved, types]).toEqual([
      true,
      [COVER_LETTER_SET, COVER_LETTER_REMOVED, COVER_LETTER_SET],
    ]);
  });
});
