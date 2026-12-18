import { randomUUID } from "node:crypto";
import { CandidateId } from "@northstar/domain";
import { and, eq, sql } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { bankAnswer } from "./answer-schema.js";
import { approvalDecision, approvalRequest } from "./approval-schema.js";
import {
  readByHandTarget,
  readNewestBankAnswers,
  recordByHandPrefill,
} from "./by-hand-fill-write.js";
import type { Db } from "./db.js";
import { recordPackageNeedsHuman } from "./package-write.js";
import { readApplicationTimeline } from "./pipeline-read.js";
import { readApplicationProgress } from "./progress-read.js";
import { readPressSubmitJobs } from "./queue-read.js";
import { domainEvent, jobSource } from "./schema.js";
import { createTestDb, seedApplication } from "./test/pglite.js";

// The by-hand fill's reads and event (NS-402, ADR-0048) on PGlite. Synthetic data only.

const GOOGLE = "https://www.google.com/about/careers/applications/jobs/results/1-engineer/";
const BASIS = "a".repeat(64);

let db: Db;
let close: () => Promise<void>;
let candidateId: CandidateId;
let applicationId: string;
let jobId: string;

beforeEach(async () => {
  ({ db, close } = await createTestDb());
  const seeded = await seedApplication(db, "queued");
  candidateId = CandidateId.parse(seeded.candidateId);
  applicationId = seeded.applicationId;
  jobId = seeded.jobId;
});

afterEach(async () => {
  await close();
});

async function addSource(url: string, ats: "greenhouse" | null = null, method = "jsonld") {
  await db.insert(jobSource).values({
    candidateId,
    jobId,
    url,
    method,
    ats,
    atsPostingId: ats === null ? null : "123",
  });
}

// A SmartRecruiters board's copy of one posting (NS-488), read through its API.
const SMARTRECRUITERS = "https://jobs.smartrecruiters.com/Initech/1001";
async function addSmartRecruitersSource() {
  await db.insert(jobSource).values({
    candidateId,
    jobId,
    url: SMARTRECRUITERS,
    method: "ats_api",
    ats: "smartrecruiters",
    atsPostingId: "1001",
  });
}

async function stop(reasons: Record<string, number>, basis = BASIS) {
  const r = await recordPackageNeedsHuman(db, { candidateId, applicationId, reasons, basis });
  if (!r.ok) throw new Error("seed: stop refused");
}

const prefill = (grantKey = "0000000000000001") =>
  recordByHandPrefill(db, { candidateId, applicationId, answerCount: 3, contact: true, grantKey });

describe("readByHandTarget", () => {
  it("names the site, the company and the stop for an application stopped to apply by hand", async () => {
    await addSource(GOOGLE);
    await stop({ apply_by_hand: 1 });
    expect(await readByHandTarget(db, candidateId, applicationId)).toEqual({
      stopped: true,
      site: "google",
      fillAt: null,
      company: "Example Corp",
    });
  });

  it("never fills a Copilot page whose host only a feed item or pasted text names (NS-477)", async () => {
    await addSource("https://careers.example.com/jobs/7", null, "text");
    await stop({ apply_by_hand: 1 });
    expect(await readByHandTarget(db, candidateId, applicationId)).toMatchObject({
      site: null,
      fillAt: null,
    });
  });

  it("names a Copilot page and where the extension may fill it (NS-477)", async () => {
    await addSource("https://careers.example.com/jobs/7");
    await stop({ apply_by_hand: 1 });
    expect(await readByHandTarget(db, candidateId, applicationId)).toEqual({
      stopped: true,
      site: "employer",
      fillAt: { host: "careers.example.com", pathPrefix: "" },
      company: "Example Corp",
    });
  });

  it("never gives a fill target on a SmartRecruiters posting (NS-488)", async () => {
    await addSmartRecruitersSource();
    await stop({ apply_by_hand: 1 });
    expect(await readByHandTarget(db, candidateId, applicationId)).toEqual({
      stopped: true,
      site: null,
      fillAt: null,
      company: "Example Corp",
    });
  });

  it("is not stopped while the newest stop is another reason", async () => {
    await addSource(GOOGLE);
    await stop({ no_contact: 1 });
    expect((await readByHandTarget(db, candidateId, applicationId))?.stopped).toBe(false);
  });

  it("names no site for a job with an ATS source", async () => {
    await addSource(GOOGLE);
    await addSource("https://boards.greenhouse.io/example/jobs/123", "greenhouse");
    await stop({ apply_by_hand: 1 });
    expect((await readByHandTarget(db, candidateId, applicationId))?.site).toBeNull();
  });

  it("finds nothing for another candidate's application", async () => {
    const other = await seedApplication(db, "queued");
    expect(
      await readByHandTarget(db, CandidateId.parse(other.candidateId), applicationId),
    ).toBeNull();
  });
});

describe("recordByHandPrefill", () => {
  it("writes one by_hand.prefilled event per grant, with ids and counts only", async () => {
    await prefill();
    await prefill();
    const rows = await db
      .select({ type: domainEvent.type, actor: domainEvent.actor, payload: domainEvent.payload })
      .from(domainEvent)
      .where(
        and(eq(domainEvent.candidateId, candidateId), eq(domainEvent.type, "by_hand.prefilled")),
      );
    expect(rows).toEqual([
      {
        type: "by_hand.prefilled",
        actor: "user",
        payload: { applicationId, answers: 3, contact: true },
      },
    ]);
  });

  it("writes a one-click fill as the extension's, never Paul's (NS-522)", async () => {
    await recordByHandPrefill(db, {
      candidateId,
      applicationId,
      answerCount: 2,
      contact: true,
      grantKey: "0000000000000009",
      via: "match",
    });
    const rows = await db
      .select({
        actor: domainEvent.actor,
        reason: domainEvent.reason,
        payload: domainEvent.payload,
      })
      .from(domainEvent)
      .where(eq(domainEvent.type, "by_hand.prefilled"));
    expect(rows).toEqual([
      {
        actor: "agent:extension",
        reason: "The extension filled a job site's form from Northstar",
        payload: { applicationId, answers: 2, contact: true, method: "match" },
      },
    ]);
  });

  it("records a served file by role, hash and size only (NS-523)", async () => {
    const file = { role: "resume" as const, sha256: "b".repeat(64), byteSize: 2048 };
    await recordByHandPrefill(db, {
      candidateId,
      applicationId,
      answerCount: 2,
      contact: true,
      grantKey: "000000000000000a",
      via: "match",
      files: [file],
    });
    const rows = await db
      .select({ payload: domainEvent.payload })
      .from(domainEvent)
      .where(eq(domainEvent.type, "by_hand.prefilled"));
    expect(rows).toEqual([
      { payload: { applicationId, answers: 2, contact: true, method: "match", files: [file] } },
    ]);
  });

  it("refuses a file entry that carries a name, and writes nothing (NS-523)", async () => {
    const r = await recordByHandPrefill(db, {
      candidateId,
      applicationId,
      answerCount: 2,
      contact: true,
      grantKey: "000000000000000b",
      via: "match",
      files: [
        { role: "resume", sha256: "b".repeat(64), byteSize: 2048, fileName: "resume.pdf" },
      ] as never,
    });
    const rows = await db
      .select({ id: domainEvent.id })
      .from(domainEvent)
      .where(eq(domainEvent.type, "by_hand.prefilled"));
    expect({ r, rows }).toEqual({ r: { ok: false, error: { kind: "InvalidInput" } }, rows: [] });
  });

  it("leaves the apply_by_hand stop in place after a fill", async () => {
    await stop({ apply_by_hand: 1 });
    await prefill();
    const facts = await readApplicationProgress(db, candidateId, [applicationId]);
    expect(facts.get(applicationId)?.needs).toEqual({ apply_by_hand: 1 });
  });

  it("refuses another candidate's application", async () => {
    const other = await seedApplication(db, "queued");
    expect(
      await recordByHandPrefill(db, {
        candidateId: CandidateId.parse(other.candidateId),
        applicationId,
        answerCount: 1,
        contact: false,
        grantKey: "0000000000000001",
      }),
    ).toEqual({ ok: false, error: { kind: "NotFound" } });
  });

  it("refuses a malformed grant key", async () => {
    expect(await prefill("not-a-key")).toEqual({ ok: false, error: { kind: "InvalidInput" } });
  });
});

describe("readNewestBankAnswers", () => {
  // Stored rows only: the Gate's own tests cover how an answer is banked, so its triggers are off
  // while these rows are seeded.
  async function banked(canonicalId: string, decidedBy: "user" | "policy") {
    const requestId = randomUUID();
    const decisionId = randomUUID();
    const now = new Date();
    await db.execute(sql`set session_replication_role = replica`);
    try {
      await db.insert(approvalRequest).values({
        id: requestId,
        candidateId,
        kind: "answer",
        subject: `answer:${randomUUID()}`,
        contentSha256: "b".repeat(64),
        actor: "system",
        idempotencyKey: `test:${requestId}`,
        requestedAt: now,
      });
      await db.insert(approvalDecision).values({
        id: decisionId,
        candidateId,
        requestId,
        decision: "approved",
        decidedBy,
        policySetId: decidedBy === "policy" ? randomUUID() : null,
        ruleName: decidedBy === "policy" ? "Grounded answers" : null,
        decidedAt: now,
        effectiveAt: now,
      });
      await db.insert(bankAnswer).values({
        id: randomUUID(),
        candidateId,
        canonicalId,
        kind: "reusable_narrative",
        version: 1,
        shortText: `An answer to ${canonicalId}.`,
        approvalDecisionId: decisionId,
      });
    } finally {
      await db.execute(sql`reset session_replication_role`);
    }
  }

  it("leaves out an answer a rule banked when only Paul's own are asked for", async () => {
    await banked("about-yourself", "user");
    await banked("conflict", "policy");
    const ids = (await readNewestBankAnswers(db, candidateId, { approvedByPaulOnly: true })).map(
      (b) => b.canonicalId,
    );
    expect(ids).toEqual(["about-yourself"]);
  });

  it("gives every newest answer, a rule's too, when not asked to leave any out", async () => {
    await banked("about-yourself", "user");
    await banked("conflict", "policy");
    const ids = (await readNewestBankAnswers(db, candidateId)).map((b) => b.canonicalId);
    expect(ids).toEqual(["about-yourself", "conflict"]);
  });
});

describe("readPressSubmitJobs (NS-477)", () => {
  it("names a Copilot job only when its page's terms allow a visit", async () => {
    await addSource("https://careers.example.com/jobs/7");
    expect([
      [...(await readPressSubmitJobs(db, candidateId, [jobId], () => true))],
      [...(await readPressSubmitJobs(db, candidateId, [jobId], () => false))],
    ]).toEqual([[jobId], []]);
  });
});

describe("SmartRecruiters jobs are never said to be filled by the extension (NS-488)", () => {
  it("leaves a SmartRecruiters job out of You'll press Submit", async () => {
    await addSmartRecruitersSource();
    expect([...(await readPressSubmitJobs(db, candidateId, [jobId], () => true))]).toEqual([]);
  });

  it("gives its posting as the page Paul applies on, marked as one with no fill", async () => {
    await addSmartRecruitersSource();
    const timeline = await readApplicationTimeline(db, candidateId, applicationId);
    expect([timeline?.byHandUrl, timeline?.copilot, timeline?.noFill]).toEqual([
      SMARTRECRUITERS,
      false,
      true,
    ]);
  });

  it("still names a career site's Copilot page on the timeline", async () => {
    await addSource("https://careers.example.com/jobs/7");
    const timeline = await readApplicationTimeline(db, candidateId, applicationId);
    expect([timeline?.byHandUrl, timeline?.copilot, timeline?.noFill]).toEqual([
      "https://careers.example.com/jobs/7",
      true,
      false,
    ]);
  });
});
