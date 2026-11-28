import { CandidateId } from "@northstar/domain";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Db } from "./db.js";
import { readBriefTarget } from "./interview-brief-read.js";
import { candidate } from "./schema.js";
import { createTestDb, type Seeded, seedApplication } from "./test/pglite.js";

// The brief's target (NS-283 slice 3a) on PGlite. Synthetic rows only.

let db: Db;
let close: () => Promise<void>;
let seeded: Seeded;

beforeEach(async () => {
  ({ db, close } = await createTestDb());
  seeded = await seedApplication(db, "submitted");
});
afterEach(() => close());

describe("readBriefTarget", () => {
  it("gives the application's job and company", async () => {
    expect(
      await readBriefTarget(db, CandidateId.parse(seeded.candidateId), seeded.applicationId),
    ).toEqual({ jobId: seeded.jobId, companyId: seeded.companyId });
  });

  it("gives nothing for another candidate's application", async () => {
    const [other] = await db.insert(candidate).values({ displayName: "Other" }).returning();
    if (!other) throw new Error("no candidate");
    expect(await readBriefTarget(db, CandidateId.parse(other.id), seeded.applicationId)).toBeNull();
  });
});
