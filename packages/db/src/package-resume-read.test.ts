import { CandidateId } from "@northstar/domain";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Db } from "./db.js";
import { readJobResume, readPackageResume } from "./package-resume-read.js";
import { experienceAtom, profileSource, role } from "./profile-schema.js";
import { candidate } from "./schema.js";
import { recordTailorRefused } from "./tailor-usable.js";
import { saveTailoredResume } from "./tailor-write.js";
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

  it("takes the version behind the package's own PDF and counts only that resume import's lines", async () => {
    const requestId = await filed();
    const [resume] = await db
      .select({ id: profileSource.id })
      .from(profileSource)
      .where(eq(profileSource.kind, "resume"));
    if (!resume) throw new Error("no resume import");
    const [linkedin] = await db
      .insert(profileSource)
      .values({
        candidateId,
        kind: "linkedin",
        fileName: "Positions.csv",
        textSha256: "c".repeat(64),
      })
      .returning({ id: profileSource.id });
    if (!linkedin) throw new Error("no linkedin import");
    const atom = (sourceId: string, position: number) => ({
      candidateId,
      sourceId,
      what: `Synthetic line ${position}`,
      sourceQuote: `Synthetic line ${position}`,
      position,
    });
    await db
      .insert(experienceAtom)
      .values(
        [0, 1, 2].map((i) => atom(resume.id, i)).concat([0, 1].map((i) => atom(linkedin.id, i))),
      );
    // A newer version for the same job with another PDF: the package doesn't send it.
    await saveTailoredResume(db, {
      candidateId,
      jobId: fixture.jobId,
      profileSourceId: resume.id,
      resume: { newer: true },
      validation: { ok: true },
      score: {},
      droppedSkills: [],
      summary: {
        lines: 0,
        atoms: 0,
        addedSkills: 0,
        droppedSkills: 0,
        notClaimed: 0,
        keywordsCovered: 0,
        keywordsTotal: 0,
        titleMatch: "none",
        atsPass: true,
        valid: true,
        failures: 0,
      },
      pdf: new TextEncoder().encode("%PDF-1.7 newer synthetic"),
    });
    const found = await readPackageResume(db, candidateId, requestId);
    expect({
      pdf: found?.pdf ? new TextDecoder().decode(found.pdf) : null,
      resume: found?.resume,
      importLines: found?.importLines,
    }).toEqual({ pdf: "%PDF-1.7 synthetic", resume: {}, importLines: 3 });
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

// Where each line came from (NS-413): the import's lines and roles, and the stored check.
describe("a resume's sources", () => {
  async function resumeImport(): Promise<string> {
    const [resume] = await db
      .select({ id: profileSource.id })
      .from(profileSource)
      .where(eq(profileSource.kind, "resume"));
    if (!resume) throw new Error("no resume import");
    return resume.id;
  }

  async function withLines(sourceId: string): Promise<{ atomId: string; roleId: string }> {
    const [r] = await db
      .insert(role)
      .values({ candidateId, sourceId, employer: "Example Co", title: "Engineer", position: 0 })
      .returning({ id: role.id });
    const [a] = await db
      .insert(experienceAtom)
      .values({
        candidateId,
        sourceId,
        roleId: r?.id,
        what: "Built a synthetic thing",
        sourceQuote: "Built a synthetic thing for example.com",
        position: 0,
      })
      .returning({ id: experienceAtom.id });
    if (!r || !a) throw new Error("no rows");
    return { atomId: a.id, roleId: r.id };
  }

  it("gives each of the import's lines by its id, its roles, and whether the version passed its check", async () => {
    const requestId = await filed();
    const { atomId, roleId } = await withLines(await resumeImport());
    const found = await readPackageResume(db, candidateId, requestId);
    expect({
      sourceLines: found?.sourceLines,
      roles: found?.roles,
      validationOk: found?.validationOk,
    }).toEqual({
      sourceLines: { [atomId]: "Built a synthetic thing for example.com" },
      roles: { [roleId]: { title: "Engineer", employer: "Example Co" } },
      validationOk: true,
    });
  });

  it("reads a job's usable resume for its own page, and nothing once its newest tailoring was refused", async () => {
    await filed();
    const sourceId = await resumeImport();
    const { atomId } = await withLines(sourceId);
    const found = await readJobResume(db, candidateId, fixture.jobId);
    expect({
      pdf: found?.pdf ? new TextDecoder().decode(found.pdf) : null,
      sourceLines: found?.sourceLines,
      validationOk: found?.validationOk,
    }).toEqual({
      pdf: "%PDF-1.7 synthetic",
      sourceLines: { [atomId]: "Built a synthetic thing for example.com" },
      validationOk: true,
    });
    await recordTailorRefused(db, {
      candidateId,
      jobId: fixture.jobId,
      profileSourceId: sourceId,
      pageSha256: "d".repeat(64),
      failures: 1,
    });
    expect(await readJobResume(db, candidateId, fixture.jobId)).toBeNull();
  });

  it("reads no job resume for another candidate's job or a malformed id", async () => {
    await filed();
    const [other] = await db.insert(candidate).values({ displayName: "Other" }).returning();
    if (!other) throw new Error("no candidate");
    expect([
      await readJobResume(db, CandidateId.parse(other.id), fixture.jobId),
      await readJobResume(db, candidateId, "not-a-uuid"),
    ]).toEqual([null, null]);
  });
});
