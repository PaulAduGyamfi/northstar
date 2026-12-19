import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { CandidateId } from "@northstar/domain";
import { sql } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { claimSubmission, recordNeedsHuman, recordSubmitted } from "./apply-write.js";
import { decideApprovals } from "./approval-write.js";
import type { Db } from "./db.js";
import { readSubmissionDurations } from "./submission-latency-read.js";
import { packageFixture } from "./test/package-fixture.js";
import { createTestDb, seedApplication } from "./test/pglite.js";

// The latency read (NS-547), on PGlite with synthetic rows only.
let db: Db;
let close: () => Promise<void>;
let candidateId: CandidateId;

beforeEach(async () => {
  ({ db, close } = await createTestDb());
  candidateId = CandidateId.parse((await seedApplication(db, "queued")).candidateId);
});

afterEach(async () => {
  await close();
});

// A filed, approved and claimed package, as sent-read.test.ts builds one.
async function claimed() {
  const fixture = await packageFixture(db, candidateId);
  const filed = await fixture.file({ fields: { question_1: "Yes" } });
  if (!filed.ok) throw new Error(filed.error.kind);
  const decided = await decideApprovals(db, {
    candidateId,
    requestIds: [filed.value.requestId],
    decision: "approve",
  });
  const outcome = decided.ok ? decided.value[0]?.result : undefined;
  if (!outcome?.ok) throw new Error("not approved");
  // Past APPLY-007's gap after the fixture's own submission.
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
  return claim.value.submission.submissionId;
}

const LONG_AGO = new Date("2000-01-01T00:00:00Z");

// What a row says, without its times (the test clock moves them): the fixture adds one earlier
// submitted Greenhouse run of its own.
const shapes = (rows: Awaited<ReturnType<typeof readSubmissionDurations>>) =>
  rows
    .map((r) => [r.ats, r.status, r.reason, r.finishedAt === null ? "open" : "finished"])
    .sort((a, b) => String(a).localeCompare(String(b)));

describe("readSubmissionDurations", () => {
  it("gives each of the candidate's runs as five fields only", async () => {
    const submissionId = await claimed();
    const done = await recordSubmitted(db, candidateId, submissionId, {
      confirmationHtml: "<p>Thanks</p>",
      screenshotPng: new Uint8Array([137, 80, 78, 71]),
      fieldValues: { first_name: "Test" },
      resumeSha256: "e".repeat(64),
    });
    if (!done.ok) throw new Error(done.error.kind);
    const rows = await readSubmissionDurations(db, candidateId, LONG_AGO);
    expect(rows.map((r) => Object.keys(r).sort())).toEqual([
      ["ats", "finishedAt", "reason", "startedAt", "status"],
      ["ats", "finishedAt", "reason", "startedAt", "status"],
    ]);
    expect(shapes(rows)).toEqual([
      ["greenhouse", "submitted", null, "finished"],
      ["greenhouse", "submitted", null, "finished"],
    ]);
  });

  it("gives a finish no earlier than its start, both from the database clock", async () => {
    const submissionId = await claimed();
    await recordSubmitted(db, candidateId, submissionId, {
      confirmationHtml: "<p>Thanks</p>",
      screenshotPng: new Uint8Array([137, 80, 78, 71]),
      fieldValues: { first_name: "Test" },
      resumeSha256: "e".repeat(64),
    });
    const rows = await readSubmissionDurations(db, candidateId, LONG_AGO);
    expect(rows.map((r) => r.finishedAt !== null && r.finishedAt >= r.startedAt)).toEqual([
      true,
      true,
    ]);
  });

  it("gives a stopped run its reason code and a run under way no finish", async () => {
    const stoppedId = await claimed();
    const stopped = await recordNeedsHuman(
      db,
      candidateId,
      stoppedId,
      "captcha",
      "https://boards.greenhouse.io/example/jobs/1",
    );
    if (!stopped.ok) throw new Error(stopped.error.kind);
    expect(shapes(await readSubmissionDurations(db, candidateId, LONG_AGO))).toEqual([
      ["greenhouse", "needs_human", "captcha", "finished"],
      ["greenhouse", "submitted", null, "finished"],
    ]);
  });

  it("gives a run still under way with no finish", async () => {
    await claimed();
    expect(shapes(await readSubmissionDurations(db, candidateId, LONG_AGO))).toEqual([
      ["greenhouse", "in_progress", null, "open"],
      ["greenhouse", "submitted", null, "finished"],
    ]);
  });

  it("gives nothing of another candidate's runs", async () => {
    await claimed();
    const other = CandidateId.parse((await seedApplication(db, "queued")).candidateId);
    expect(await readSubmissionDurations(db, other, LONG_AGO)).toEqual([]);
  });

  it("gives nothing that started before the day asked for", async () => {
    await claimed();
    const later = new Date(Date.now() + 365 * 24 * 60 * 60 * 1000);
    expect(await readSubmissionDurations(db, candidateId, later)).toEqual([]);
  });

  it("selects only the five latency columns from the ledger", () => {
    const source = readFileSync(new URL("./submission-latency-read.ts", import.meta.url), "utf8");
    const select = source.match(/\.select\(\{([\s\S]*?)\}\)/)?.[1] ?? "";
    const keys = [...select.matchAll(/(\w+):/g)].map((m) => m[1]).sort();
    expect(keys).toEqual(["ats", "finishedAt", "reason", "startedAt", "status"]);
  });
});
