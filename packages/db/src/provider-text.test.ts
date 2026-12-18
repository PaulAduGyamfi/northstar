import { CandidateId } from "@northstar/domain";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { readAuditInput } from "./audit-write.js";
import { readSnapshotJobs } from "./company-snapshot-write.js";
import { saveDraftedCoverLetter } from "./cover-letter-draft-write.js";
import { coverLetter } from "./cover-letter-schema.js";
import type { Db } from "./db.js";
import { fitScore } from "./fit-schema.js";
import { PREFERENCE_DEFAULTS, saveFitScore, savePreferences } from "./fit-write.js";
import { profileSource } from "./profile-schema.js";
import { writeProfileImport } from "./profile-write.js";
import { hasProviderText, PROVIDER_NOT_CLAIMED } from "./provider-text.js";
import { application, job, jobSource } from "./schema.js";
import { tailoredResume } from "./tailor-schema.js";
import { saveTailoredResume } from "./tailor-write.js";
import { createTestDb, seedApplication } from "./test/pglite.js";

// Provider-supplied text stays out of append-only tables (NS-537, Paul's choice on #1301).
// Synthetic postings only.

const NOW = new Date("2026-12-18T12:00:00Z");

let db: Db;
let close: () => Promise<void>;
let candidateId: CandidateId;
let companyId: string;

beforeEach(async () => {
  ({ db, close } = await createTestDb());
  const seeded = await seedApplication(db, "queued");
  candidateId = CandidateId.parse(seeded.candidateId);
  companyId = seeded.companyId;
  sourceId = null;
});

afterEach(async () => {
  await close();
});

let n = 0;
// A ready job of the seeded company whose first source is `first`, optionally followed by `then`.
async function jobWith(first: "provider" | "ats_api", then?: "provider" | "ats_api") {
  const [row] = await db
    .insert(job)
    .values({
      candidateId,
      companyId,
      title: "Platform Engineer",
      url: `https://jobs.example.com/${++n}`,
      description: "Example Co builds things. Reach jane@example.com.",
      requirements: ["Run Postgres"],
    })
    .returning({ id: job.id });
  const jobId = row?.id ?? "";
  const methods = then ? [first, then] : [first];
  for (const [i, method] of methods.entries()) {
    await db.insert(jobSource).values({
      candidateId,
      jobId,
      // Read times set here, so the order never falls back to the random id.
      fetchedAt: new Date(NOW.getTime() + i * 1000),
      url: `https://jobs.example.com/${n}/${method}`,
      method,
      ats: method === "ats_api" ? "greenhouse" : null,
      atsPostingId: method === "ats_api" ? `${9000 + n}` : null,
      ...(method === "provider"
        ? { provider: "fantastic_jobs" as const, providerPostingId: `fj-${n}` }
        : {}),
    });
  }
  return jobId;
}

// One resume import per test, so a repeat save compares like with like.
let sourceId: string | null = null;
async function profileSourceId(): Promise<string> {
  if (sourceId !== null) return sourceId;
  const [row] = await db
    .insert(profileSource)
    .values({ candidateId, kind: "resume", fileName: "resume.md", textSha256: "c".repeat(64) })
    .returning({ id: profileSource.id });
  sourceId = row?.id ?? "";
  return sourceId;
}

describe("hasProviderText", () => {
  it("is true for a job whose first source is a provider's", async () => {
    expect(await hasProviderText(db, candidateId, await jobWith("provider", "ats_api"))).toBe(true);
  });

  it("is false for a job first found on its board, even with a provider's source later", async () => {
    expect(await hasProviderText(db, candidateId, await jobWith("ats_api", "provider"))).toBe(
      false,
    );
  });
});

describe("company snapshots", () => {
  it("never offer a job whose text a provider supplied for quoting", async () => {
    const board = await jobWith("ats_api");
    const provider = await jobWith("provider");
    const ids = (await readSnapshotJobs(db, candidateId, companyId))?.jobs.map((j) => j.id) ?? [];
    expect([ids.includes(board), ids.includes(provider)]).toEqual([true, false]);
  });
});

describe("resume audits", () => {
  it("never take a job whose text a provider supplied as a target", async () => {
    await writeProfileImport(db, {
      candidateId,
      fileName: "resume.txt",
      textSha256: "e".repeat(64),
      promptVersion: 1,
      model: "claude-opus-5-5",
      traceId: null,
      call: {},
      extract: { roles: [], education: [], atoms: [], skills: [], certifications: [], links: [] },
    });
    const board = await jobWith("ats_api");
    const provider = await jobWith("provider");
    await db
      .update(job)
      .set({ requirements: ["Board line"] })
      .where(eq(job.id, board));
    await db
      .update(job)
      .set({ requirements: ["Provider line"] })
      .where(eq(job.id, provider));
    const targets = (await readAuditInput(db, candidateId))?.targets ?? [];
    expect([targets.includes("Board line"), targets.includes("Provider line")]).toEqual([
      true,
      false,
    ]);
  });
});

describe("fit scores", () => {
  const evidence = {
    matched: [{ requirement: "Run Postgres", kind: "must", atomIds: ["a1"] }],
    unmatched: [{ requirement: "Email jane@example.com", kind: "nice" }],
    title: { status: "exact", levelMismatch: false },
  };

  async function scoreAndRead(jobId: string) {
    const prefs = await savePreferences(db, { candidateId, values: PREFERENCE_DEFAULTS, now: NOW });
    if (prefs.status !== "saved") throw new Error("no preferences");
    await saveFitScore(db, {
      candidateId,
      now: NOW,
      jobId,
      preferenceId: prefs.current.id,
      preferenceVersion: prefs.current.version,
      profileSourceId: await profileSourceId(),
      jobFingerprint: "f".repeat(64),
      score: 70,
      band: "suggest",
      reason: "ok",
      stretch: false,
      components: { title: 1 },
      evidence,
    });
    const [row] = await db
      .select({ evidence: fitScore.evidence })
      .from(fitScore)
      .where(eq(fitScore.jobId, jobId));
    return row?.evidence;
  }

  it("store a provider job's evidence without its requirement lines, kinds and ids kept", async () => {
    expect(await scoreAndRead(await jobWith("provider"))).toEqual({
      ...evidence,
      matched: [{ requirement: "", kind: "must", atomIds: ["a1"] }],
      unmatched: [{ requirement: "", kind: "nice" }],
    });
  });

  it("store a board job's evidence as given", async () => {
    expect(await scoreAndRead(await jobWith("ats_api"))).toEqual(evidence);
  });
});

describe("tailored resumes", () => {
  const resume = { lines: [], notClaimed: ["not claimed: Run Postgres (no evidence)"] };
  const score = { title: "exact", keywords: { covered: 1, total: 2, missing: ["Run Postgres"] } };

  async function tailorAndRead(jobId: string) {
    await saveTailoredResume(db, {
      candidateId,
      jobId,
      profileSourceId: await profileSourceId(),
      resume,
      validation: { ok: true },
      score,
      droppedSkills: [],
      summary: {
        lines: 0,
        atoms: 0,
        addedSkills: 0,
        droppedSkills: 0,
        notClaimed: 1,
        keywordsCovered: 1,
        keywordsTotal: 2,
        titleMatch: "exact",
        atsPass: true,
        valid: true,
        failures: 0,
      },
      pdf: new TextEncoder().encode("%PDF-1.7 resume"),
    });
    const [row] = await db
      .select({ resume: tailoredResume.resume, score: tailoredResume.score })
      .from(tailoredResume)
      .where(eq(tailoredResume.jobId, jobId));
    return row;
  }

  it("store a provider job's notes and score without its requirement lines, counts kept", async () => {
    expect(await tailorAndRead(await jobWith("provider"))).toEqual({
      resume: { lines: [], notClaimed: [PROVIDER_NOT_CLAIMED] },
      score: { title: "exact", keywords: { covered: 1, total: 2, missing: [""] } },
    });
  });

  it("store nothing new when the same provider job is saved again", async () => {
    const jobId = await jobWith("provider");
    await tailorAndRead(jobId);
    await tailorAndRead(jobId);
    const versions = await db
      .select({ version: tailoredResume.version })
      .from(tailoredResume)
      .where(eq(tailoredResume.jobId, jobId));
    expect(versions).toEqual([{ version: 1 }]);
  });

  it("store a board job's notes and score as given", async () => {
    expect(await tailorAndRead(await jobWith("ats_api"))).toEqual({ resume, score });
  });
});

describe("drafted cover letters", () => {
  async function draftAndRead(jobId: string) {
    const [app] = await db
      .insert(application)
      .values({ candidateId, jobId, status: "queued" })
      .returning({ id: application.id });
    const applicationId = app?.id ?? "";
    await saveDraftedCoverLetter(db, {
      candidateId,
      applicationId,
      draft: { paragraphs: [], followUps: ["Ask about Run Postgres"] },
      letterText: "Dear hiring team,\n\nI am applying for this role.",
      evidenceIds: ["story-1"],
      promptVersion: "v1",
      pdf: new TextEncoder().encode(`%PDF-1.7 letter ${applicationId}`),
    });
    const [row] = await db
      .select({ draft: coverLetter.draft })
      .from(coverLetter)
      .where(eq(coverLetter.applicationId, applicationId));
    return row?.draft;
  }

  it("keep no model follow-ups for a job whose text a provider supplied", async () => {
    expect(await draftAndRead(await jobWith("provider"))).toEqual({
      paragraphs: [],
      followUps: [],
    });
  });

  it("keep a board job's draft as given", async () => {
    expect(await draftAndRead(await jobWith("ats_api"))).toEqual({
      paragraphs: [],
      followUps: ["Ask about Run Postgres"],
    });
  });
});
