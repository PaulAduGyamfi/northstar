import { randomUUID } from "node:crypto";
import { CandidateId } from "@northstar/domain";
import { sql } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { claimSubmission, recordNeedsHuman, recordSubmitted } from "./apply-write.js";
import { decideApprovals } from "./approval-write.js";
import type { Db } from "./db.js";
import { readPackageInputs } from "./package-read.js";
import { readSentApplication } from "./sent-read.js";
import { packageFixture } from "./test/package-fixture.js";
import { createTestDb, seedApplication } from "./test/pglite.js";

// What was sent on an application (NS-327), on PGlite with synthetic rows only.
let db: Db;
let close: () => Promise<void>;
let candidateId: CandidateId;

beforeEach(async () => {
  ({ db, close } = await createTestDb());
  const seeded = await seedApplication(db, "queued");
  candidateId = CandidateId.parse(seeded.candidateId);
});

afterEach(async () => {
  await close();
});

const HTML = "<html><body><h1>Thanks for applying</h1></body></html>";

// A filed package approved by Paul and claimed by the Apply Gateway: the application, its request
// and the submission, plus the resume SHA-256 the package names.
async function claimed() {
  const fixture = await packageFixture(db, candidateId);
  const filed = await fixture.file({ fields: { question_1: "Yes, happy to relocate" } });
  if (!filed.ok) throw new Error(filed.error.kind);
  const decided = await decideApprovals(db, {
    candidateId,
    requestIds: [filed.value.requestId],
    decision: "approve",
  });
  const outcome = decided.ok ? decided.value[0]?.result : undefined;
  if (!outcome?.ok) throw new Error("not approved");
  // The fixture records another job's submission now; the claim keeps APPLY-007's 90 s gap, so the
  // database's test clock moves past it.
  await db.execute(
    sql`select set_config('northstar.gate_test_now', ${new Date(Date.now() + 300_000).toISOString()}, false)`,
  );
  const claim = await claimSubmission(db, {
    candidateId,
    applicationId: fixture.applicationId,
    decisionId: outcome.value.decisionId,
    ats: "greenhouse",
    postingId: randomUUID(),
  });
  if (!claim.ok || !claim.value.claimed) throw new Error("not claimed");
  const inputs = await readPackageInputs(db, candidateId, fixture.applicationId);
  return {
    applicationId: fixture.applicationId,
    requestId: filed.value.requestId,
    submissionId: claim.value.submission.submissionId,
    resumeSha256: inputs?.resume?.pdfSha256 ?? "",
  };
}

async function sent(resumeSha256?: string) {
  const c = await claimed();
  const done = await recordSubmitted(db, candidateId, c.submissionId, {
    confirmationHtml: HTML,
    screenshotPng: new Uint8Array([137, 80, 78, 71]),
    fieldValues: { first_name: "Test", question_1: "Yes, happy to relocate" },
    resumeSha256: resumeSha256 ?? c.resumeSha256,
  });
  if (!done.ok) throw new Error(done.error.kind);
  return c;
}

describe("readSentApplication", () => {
  it("gives a sent application's site, approval, request, page and what was typed", async () => {
    const c = await sent();
    const read = await readSentApplication(db, candidateId, c.applicationId);
    expect({ ...read, sentAt: read?.sentAt instanceof Date }).toEqual({
      ats: "greenhouse",
      sentAt: true,
      approvedBy: "user",
      requestId: c.requestId,
      confirmationHtml: HTML,
      fieldValues: { first_name: "Test", question_1: "Yes, happy to relocate" },
      sameResume: true,
    });
  });

  it("says when the resume sent isn't the one the approved package named", async () => {
    const c = await sent("e".repeat(64));
    expect((await readSentApplication(db, candidateId, c.applicationId))?.sameResume).toBe(false);
  });

  it("gives nothing while the submission is still under way", async () => {
    const c = await claimed();
    expect(await readSentApplication(db, candidateId, c.applicationId)).toBe(null);
  });

  it("gives nothing for a submission that stopped for Paul", async () => {
    const c = await claimed();
    const stopped = await recordNeedsHuman(
      db,
      candidateId,
      c.submissionId,
      "captcha",
      "https://boards.greenhouse.io/example/jobs/1",
    );
    if (!stopped.ok) throw new Error(stopped.error.kind);
    expect(await readSentApplication(db, candidateId, c.applicationId)).toBe(null);
  });

  it("never reads another candidate's application", async () => {
    const c = await sent();
    const other = await seedApplication(db, "queued");
    expect(
      await readSentApplication(db, CandidateId.parse(other.candidateId), c.applicationId),
    ).toBe(null);
  });

  it("skips a malformed or unknown id", async () => {
    expect([
      await readSentApplication(db, candidateId, "not-a-uuid"),
      await readSentApplication(db, candidateId, randomUUID()),
    ]).toEqual([null, null]);
  });
});
