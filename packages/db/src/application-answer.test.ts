import { CandidateId, fieldAnswerId } from "@northstar/domain";
import { sql } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  fileTypedAnswer,
  readApplicationAnswerDrafts,
  readFieldAnswers,
  reviewApplicationAnswer,
} from "./answer-draft-write.js";
import { readSavedApplicationAnswers, saveApplicationAnswer } from "./application-answer-write.js";
import { listPendingApprovals } from "./approval-write.js";
import type { Db } from "./db.js";
import { recordPackageNeedsHuman } from "./package-write.js";
import { readPipelineWork } from "./pipeline-state-read.js";
import * as schema from "./schema.js";
import { createTestDb, seedApplication, sqlState } from "./test/pglite.js";

let db: Db;
let close: () => Promise<void>;
let candidateId: CandidateId;
let applicationId: string;
const question = "Why this role?";
const fieldName = "q1";
beforeEach(async () => {
  ({ db, close } = await createTestDb());
  const seeded = await seedApplication(db, "queued");
  candidateId = CandidateId.parse(seeded.candidateId);
  applicationId = seeded.applicationId;
});
afterEach(() => close());
const input = () => ({
  candidateId,
  applicationId,
  fieldName,
  question,
  canonicalId: fieldAnswerId(fieldName, question),
  draftCanonicalId: "why-this-company",
  text: "I enjoy building useful software.",
});

describe("confirmed local application answers", () => {
  it("takes effect immediately, reads durably and stores only one row for repeated saves", async () => {
    const saved = await saveApplicationAnswer(db, input());
    expect(saved?.text).toBe(input().text);
    expect(await saveApplicationAnswer(db, input())).toEqual(saved);
    expect(await readFieldAnswers(db, candidateId, applicationId)).toEqual([saved]);
    expect((await listPendingApprovals(db, candidateId)).length).toBe(0);
    const rows = (await db.execute(
      sql`select count(*)::int n from application_answer`,
    )) as unknown as { rows: { n: number }[] };
    expect(rows.rows[0]?.n).toBe(1);
  });
  it("supersedes a waiting draft while retaining its provenance and no approval decision", async () => {
    const filed = await fileTypedAnswer(db, {
      ...input(),
      canonicalId: "why-this-company",
      question: null,
      kind: "company_specific",
      confidence: 0.9,
    });
    if (!filed.ok) throw new Error("fixture not filed");
    const saved = await saveApplicationAnswer(db, { ...input(), requestId: filed.value.requestId });
    expect(saved).not.toBeNull();
    expect(await readApplicationAnswerDrafts(db, candidateId, applicationId)).toEqual([]);
    const rows = (await db.execute(
      sql`select source_request_id from application_answer`,
    )) as unknown as { rows: { source_request_id: string }[] };
    expect(rows.rows[0]?.source_request_id).toBe(filed.value.requestId);
    const decisions = (await db.execute(
      sql`select count(*)::int n from approval_decision`,
    )) as unknown as { rows: { n: number }[] };
    expect(decisions.rows[0]?.n).toBe(0);
  });
  it("refuses stale draft identity and another candidate's application", async () => {
    expect(
      await saveApplicationAnswer(db, {
        ...input(),
        requestId: "00000000-0000-4000-8000-000000000001",
      }),
    ).toBeNull();
    expect(
      await saveApplicationAnswer(db, {
        ...input(),
        candidateId: CandidateId.parse("00000000-0000-4000-8000-000000000002"),
      }),
    ).toBeNull();
    expect(await readSavedApplicationAnswers(db, candidateId, applicationId)).toEqual([]);
  });
  it("does not bypass a legacy answer approval undo window or change an already filed application", async () => {
    const authored = {
      ...input(),
      canonicalId: "why-this-company",
      question: null,
      kind: "company_specific" as const,
      confidence: 0.9,
    };
    expect(await reviewApplicationAnswer(db, authored)).toBe(true);
    const [draft] = await readApplicationAnswerDrafts(db, candidateId, applicationId);
    expect(draft?.effective).toBe(false);
    expect(await saveApplicationAnswer(db, { ...input(), requestId: draft?.requestId })).toBeNull();
    expect(await readFieldAnswers(db, candidateId, applicationId)).toEqual([]);
    const filed = await seedApplication(db, "awaiting_approval");
    expect(
      await saveApplicationAnswer(db, {
        ...input(),
        candidateId: CandidateId.parse(filed.candidateId),
        applicationId: filed.applicationId,
      }),
    ).toBeNull();
  });

  it("wakes only the application this saved input belongs to", async () => {
    const [company] = await db.select({ id: schema.company.id }).from(schema.company).limit(1);
    const [job] = await db
      .insert(schema.job)
      .values({
        candidateId,
        companyId: company?.id ?? null,
        title: "Test engineer",
        url: "https://jobs.example.com/other",
      })
      .returning();
    if (!job) throw new Error("fixture job missing");
    const [other] = await db
      .insert(schema.application)
      .values({ candidateId, jobId: job.id, status: "queued" })
      .returning();
    if (!other) throw new Error("fixture application missing");
    for (const id of [applicationId, other.id])
      await recordPackageNeedsHuman(db, {
        candidateId,
        applicationId: id,
        reasons: { no_bank_answer: 1 },
        basis: "a".repeat(64),
      });
    await saveApplicationAnswer(db, input());
    const work = await readPipelineWork(db, candidateId);
    expect(work.toPrepare.find((a) => a.applicationId === applicationId)?.resumeKey).toBeTruthy();
    expect(work.toPrepare.find((a) => a.applicationId === other.id)?.resumeKey).toBeUndefined();
  });

  it("keeps append-only history and the latest exact question identity", async () => {
    const first = await saveApplicationAnswer(db, input());
    const changed = {
      ...input(),
      question: "Why this new role?",
      canonicalId: fieldAnswerId(fieldName, "Why this new role?"),
      text: "My revised answer.",
    };
    const next = await saveApplicationAnswer(db, changed);
    expect(await readFieldAnswers(db, candidateId, applicationId)).toEqual([next]);
    expect(next?.answerId).not.toBe(first?.answerId);
    expect(await sqlState(db.execute(sql`delete from application_answer`))).toBe("23001");
  });
});
