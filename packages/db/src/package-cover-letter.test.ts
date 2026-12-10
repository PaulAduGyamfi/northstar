import { randomUUID } from "node:crypto";
import { CandidateId, packageSha256, parsePackage } from "@northstar/domain";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { applicationPackage } from "./application-package-schema.js";
import { requestApproval } from "./approval-write.js";
import { removeCoverLetter, setCoverLetter } from "./cover-letter-write.js";
import type { Db } from "./db.js";
import { packagesWithCoverLetter, readPackageCoverLetter } from "./package-cover-letter-read.js";
import { createTestDb, seedApplication } from "./test/pglite.js";

// The Queue's view of the cover letter a package sends (NS-390 slice 2b). Synthetic PDF bytes;
// the packages are stored directly, as only their cover letter part is read here.

let db: Db;
let close: () => Promise<void>;
let candidateId: CandidateId;
let applicationId: string;

beforeEach(async () => {
  ({ db, close } = await createTestDb());
  const seeded = await seedApplication(db, "awaiting_approval");
  candidateId = CandidateId.parse(seeded.candidateId);
  applicationId = seeded.applicationId;
});

afterEach(async () => {
  await close();
});

const LETTER = new TextEncoder().encode("%PDF-1.7 synthetic letter");

// The package as the schema reads it, so its hash is the one the Gate pins.
function parsedPackage(pkg: unknown) {
  const parsed = parsePackage(pkg);
  if (!parsed.ok) throw new Error("test package does not parse");
  return parsed.value;
}

// A stored package behind its own Gate request, with or without a cover letter.
async function storedPackage(coverLetter: { sha256: string } | null): Promise<string> {
  const pkg = {
    packageId: randomUUID(),
    applicationId,
    ats: "greenhouse",
    postingId: "4012345",
    applyUrl: "https://boards.greenhouse.io/example/jobs/4012345",
    contact: { firstName: "Test", lastName: "Person", email: "test@example.com", phone: null },
    resume: { fileName: "Test-Person-resume.pdf", sha256: "a".repeat(64) },
    coverLetter: coverLetter === null ? null : { fileName: "cover.pdf", ...coverLetter },
    fields: {},
  };
  const sha = packageSha256(parsedPackage(pkg));
  const filed = await requestApproval(db, {
    candidateId,
    kind: "application_package",
    subject: `package:${pkg.packageId}`,
    contentSha256: sha,
    facts: null,
    actor: "system",
    idempotencyKey: randomUUID(),
  });
  if (!filed.ok) throw new Error(filed.error.kind);
  const requestId = filed.value.requestId;
  await db.insert(applicationPackage).values({
    candidateId,
    requestId,
    applicationId,
    contentSha256: sha,
    package: parsedPackage(pkg),
  });
  return requestId;
}

describe("packagesWithCoverLetter", () => {
  it("names only the requests whose package sends a cover letter", async () => {
    const { sha256 } = await setCoverLetter(db, { candidateId, bytes: LETTER });
    const withLetter = await storedPackage({ sha256 });
    const without = await storedPackage(null);
    expect(await packagesWithCoverLetter(db, candidateId, [withLetter, without])).toEqual([
      { requestId: withLetter, current: true },
    ]);
  });

  it("says a letter Paul has since replaced or removed isn't his current one", async () => {
    const { sha256 } = await setCoverLetter(db, { candidateId, bytes: LETTER });
    const old = await storedPackage({ sha256 });
    await setCoverLetter(db, { candidateId, bytes: new TextEncoder().encode("%PDF-1.7 newer") });
    const replaced = await packagesWithCoverLetter(db, candidateId, [old]);
    await removeCoverLetter(db, { candidateId });
    const removed = await packagesWithCoverLetter(db, candidateId, [old]);
    expect([replaced, removed]).toEqual([
      [{ requestId: old, current: false }],
      [{ requestId: old, current: false }],
    ]);
  });

  it("never reads another candidate's packages", async () => {
    const { sha256 } = await setCoverLetter(db, { candidateId, bytes: LETTER });
    const withLetter = await storedPackage({ sha256 });
    const other = CandidateId.parse((await seedApplication(db, "discovered")).candidateId);
    expect(await packagesWithCoverLetter(db, other, [withLetter])).toEqual([]);
  });
});

describe("readPackageCoverLetter", () => {
  it("gives the stored PDF of the letter the package sends", async () => {
    const { sha256 } = await setCoverLetter(db, { candidateId, bytes: LETTER });
    const requestId = await storedPackage({ sha256 });
    expect(await readPackageCoverLetter(db, candidateId, requestId)).toEqual({
      kind: "letter",
      pdf: LETTER,
    });
  });

  it("says the package sends none", async () => {
    const requestId = await storedPackage(null);
    expect(await readPackageCoverLetter(db, candidateId, requestId)).toEqual({ kind: "none" });
  });

  it("finds nothing for an unknown request or another candidate", async () => {
    const requestId = await storedPackage(null);
    const other = CandidateId.parse((await seedApplication(db, "discovered")).candidateId);
    expect([
      await readPackageCoverLetter(db, candidateId, randomUUID()),
      await readPackageCoverLetter(db, other, requestId),
      await readPackageCoverLetter(db, candidateId, "not-a-uuid"),
    ]).toEqual([null, null, null]);
  });
});
