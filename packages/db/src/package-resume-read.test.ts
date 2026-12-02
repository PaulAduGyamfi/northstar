import { CandidateId } from "@northstar/domain";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Db } from "./db.js";
import { readPackageResume } from "./package-resume-read.js";
import { candidate } from "./schema.js";
import { type PackageFixture, packageFixture } from "./test/package-fixture.js";
import { createTestDb } from "./test/pglite.js";

// The resume a waiting application request will send (NS-318 slice 1), on PGlite. Synthetic data.

let db: Db;
let close: () => Promise<void>;
let candidateId: CandidateId;
let fixture: PackageFixture;

beforeEach(async () => {
  ({ db, close } = await createTestDb());
  const [c] = await db.insert(candidate).values({ displayName: "Test Candidate" }).returning();
  if (!c) throw new Error("no candidate");
  candidateId = CandidateId.parse(c.id);
  fixture = await packageFixture(db, candidateId);
});
afterEach(() => close());

async function filed(): Promise<string> {
  const result = await fixture.file();
  if (!result.ok) throw new Error(result.error.kind);
  return result.value.requestId;
}

describe("readPackageResume", () => {
  it("gives the stored PDF the package sends, its tailored version and the import's line count", async () => {
    const found = await readPackageResume(db, candidateId, await filed());
    expect({
      pdf: found?.pdf ? new TextDecoder().decode(found.pdf) : null,
      resume: found?.resume,
      importLines: found?.importLines,
    }).toEqual({ pdf: "%PDF-1.7 synthetic", resume: {}, importLines: 0 });
  });

  it("finds nothing for another candidate's request or a malformed id", async () => {
    const requestId = await filed();
    const [other] = await db.insert(candidate).values({ displayName: "Other" }).returning();
    if (!other) throw new Error("no candidate");
    expect([
      await readPackageResume(db, CandidateId.parse(other.id), requestId),
      await readPackageResume(db, candidateId, "not-a-uuid"),
      await readPackageResume(db, candidateId, "00000000-0000-4000-8000-000000000000"),
    ]).toEqual([null, null, null]);
  });
});
