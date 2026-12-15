import { createHash } from "node:crypto";
import { CandidateId } from "@northstar/domain";
import { and, eq, isNull } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { readApplicationResumePdf } from "./by-hand-write.js";
import type { Db } from "./db.js";
import { readPackageInputs } from "./package-read.js";
import { profileSource } from "./profile-schema.js";
import { removeActiveResume, writeProfileImport } from "./profile-write.js";
import { readOriginalOnly, setOriginalOnly } from "./resume-mode.js";
import { domainEvent } from "./schema.js";
import {
  pageSha256,
  readUsableTailoredResume,
  recordTailorRefused,
  resumeLayoutCurrent,
  TAILOR_REFUSED,
} from "./tailor-usable.js";
import { readTailorInput, saveTailoredResume, type TailorSummary } from "./tailor-write.js";
import { createTestDb, seedApplication } from "./test/pglite.js";

// Which tailored resume a job may send, and a refused tailoring (NS-403). Synthetic data only.

let db: Db;
let close: () => Promise<void>;
let candidateId: CandidateId;
let jobId: string;
let applicationId: string;

async function importResume(
  text: string,
  fileName = "resume.txt",
  original?: Uint8Array,
): Promise<string> {
  await writeProfileImport(db, {
    candidateId,
    fileName,
    ...(original ? { original } : {}),
    textSha256: text.repeat(64),
    promptVersion: 1,
    model: "claude-opus-5-5",
    traceId: null,
    call: {},
    extract: {
      roles: [
        {
          key: "r1",
          employer: "Example Corp",
          title: "Engineer",
          startMonth: "2020-01",
          endMonth: null,
          current: true,
        },
      ],
      education: [],
      atoms: [
        {
          roleKey: "r1",
          what: "Synthetic achievement",
          how: ["Go"],
          impact: null,
          scope: null,
          startMonth: null,
          endMonth: null,
          sourceQuote: `Did synthetic thing ${text} in Go.`,
          evidenceLink: null,
        },
      ],
      skills: ["Go"],
      certifications: [],
      links: [],
    },
  });
  const [current] = await db
    .select({ id: profileSource.id })
    .from(profileSource)
    .where(
      and(
        eq(profileSource.candidateId, candidateId),
        eq(profileSource.kind, "resume"),
        isNull(profileSource.supersededAt),
      ),
    );
  if (!current) throw new Error("no current import");
  return current.id;
}

const summary: TailorSummary = {
  lines: 1,
  atoms: 1,
  addedSkills: 0,
  droppedSkills: 0,
  notClaimed: 0,
  keywordsCovered: 1,
  keywordsTotal: 1,
  titleMatch: "partial",
  atsPass: true,
  valid: true,
  failures: 0,
};

// Each save differs by its score, so it stores a new version.
const save = (
  sourceId: string,
  ok: boolean,
  n: number,
  file?: { layout: "edited" | "original"; bytes: Uint8Array; format: "pdf" | "docx" },
) =>
  saveTailoredResume(db, {
    candidateId,
    jobId,
    profileSourceId: sourceId,
    resume: { sections: [], ...(file ? { layout: file.layout } : {}) },
    ...(file ? { format: file.format } : {}),
    validation: ok ? { ok: true } : { ok: false, failures: [{ item: "x", problem: "y" }] },
    score: { n },
    droppedSkills: [],
    summary,
    pdf: file?.bytes ?? new TextEncoder().encode(`%PDF-1.7 synthetic render ${n}`),
  });

const refuse = (sourceId: string, page = "a") =>
  recordTailorRefused(db, {
    candidateId,
    jobId,
    profileSourceId: sourceId,
    pageSha256: pageSha256({ page }),
    failures: 2,
  });

beforeEach(async () => {
  ({ db, close } = await createTestDb());
  const seeded = await seedApplication(db, "queued");
  candidateId = CandidateId.parse(seeded.candidateId);
  jobId = seeded.jobId;
  applicationId = seeded.applicationId;
});
afterEach(() => close());

describe("readUsableTailoredResume", () => {
  it("stops using a removed active resume without deleting its saved version", async () => {
    const source = await importResume("a");
    await save(source, true, 1);
    expect(await removeActiveResume(db, { candidateId, sourceId: source })).toBe("removed");
    expect(await readUsableTailoredResume(db, candidateId, jobId)).toEqual({ kind: "none" });
  });
  it("gives the newest version that passed its check, from the current import", async () => {
    const source = await importResume("a");
    await save(source, true, 1);
    const usable = await readUsableTailoredResume(db, candidateId, jobId);
    expect([usable.kind, usable.kind === "usable" ? usable.version : 0]).toEqual(["usable", 1]);
  });

  it("never gives a version whose stored check failed, even when it is the newest", async () => {
    const source = await importResume("a");
    await save(source, true, 1);
    await save(source, false, 2);
    const usable = await readUsableTailoredResume(db, candidateId, jobId);
    expect(usable.kind === "usable" ? usable.version : usable.kind).toBe(1);
  });

  it("gives none when the only version failed its check", async () => {
    const source = await importResume("a");
    await save(source, false, 1);
    expect(await readUsableTailoredResume(db, candidateId, jobId)).toEqual({ kind: "none" });
  });

  it("gives none for a version made from a resume import that was replaced", async () => {
    const old = await importResume("a");
    await save(old, true, 1);
    await importResume("b");
    expect(await readUsableTailoredResume(db, candidateId, jobId)).toEqual({ kind: "none" });
  });

  it("says refused when tailoring was refused after the usable version", async () => {
    const source = await importResume("a");
    await save(source, true, 1);
    await refuse(source);
    expect(await readUsableTailoredResume(db, candidateId, jobId)).toEqual({ kind: "refused" });
  });

  it("uses a passing version saved after the refusal", async () => {
    const source = await importResume("a");
    await save(source, true, 1);
    await refuse(source);
    await save(source, true, 2);
    const usable = await readUsableTailoredResume(db, candidateId, jobId);
    expect(usable.kind === "usable" ? usable.version : usable.kind).toBe(2);
  });

  it("clears a refusal when the same passing page is saved again (NS-403)", async () => {
    const source = await importResume("a");
    await save(source, true, 1);
    await refuse(source);
    const again = await save(source, true, 1);
    const usable = await readUsableTailoredResume(db, candidateId, jobId);
    expect([again, usable.kind === "usable" ? usable.version : usable.kind]).toEqual([
      { version: 2, saved: true },
      2,
    ]);
  });

  it("still stores nothing for the same page when no refusal came after it", async () => {
    const source = await importResume("a");
    await save(source, true, 1);
    expect(await save(source, true, 1)).toEqual({ version: 1, saved: false });
  });

  it("says refused when tailoring was refused before any version", async () => {
    const source = await importResume("a");
    await refuse(source);
    expect(await readUsableTailoredResume(db, candidateId, jobId)).toEqual({ kind: "refused" });
  });
});

describe("recordTailorRefused", () => {
  it("records the same refused page once, so a daily rerun adds nothing", async () => {
    const source = await importResume("a");
    const first = await refuse(source);
    const second = await refuse(source);
    const rows = await db
      .select({ id: domainEvent.id })
      .from(domainEvent)
      .where(eq(domainEvent.type, TAILOR_REFUSED));
    expect([first.recorded, second.recorded, rows.length]).toEqual([true, false, 1]);
  });

  it("writes ids and counts only, by system, with a fixed-word feed line", async () => {
    const source = await importResume("a");
    await save(source, true, 1);
    await refuse(source);
    const [row] = await db
      .select({
        actor: domainEvent.actor,
        reason: domainEvent.reason,
        payload: domainEvent.payload,
      })
      .from(domainEvent)
      .where(eq(domainEvent.type, TAILOR_REFUSED));
    expect(row).toEqual({
      actor: "system",
      reason: "The tailored resume failed its own check, so it wasn't saved: 2 problems",
      payload: { jobId, profileSourceId: source, afterVersion: 1, failures: 2 },
    });
  });

  it("refuses a page hash that isn't a SHA-256", async () => {
    const source = await importResume("a");
    await expect(
      recordTailorRefused(db, {
        candidateId,
        jobId,
        profileSourceId: source,
        pageSha256: "not-a-hash",
        failures: 1,
      }),
    ).rejects.toThrow("pageSha256 is not a SHA-256");
  });
});

describe("readers that send a tailored resume (NS-403)", () => {
  it("gives a package no resume and resumeRefused after a refusal", async () => {
    const source = await importResume("a");
    await save(source, true, 1);
    await refuse(source);
    const inputs = await readPackageInputs(db, candidateId, applicationId);
    expect([inputs?.resume, inputs?.resumeRefused]).toEqual([null, true]);
  });

  it("gives a package no resume from a version that failed its check", async () => {
    const source = await importResume("a");
    await save(source, false, 1);
    const inputs = await readPackageInputs(db, candidateId, applicationId);
    expect([inputs?.resume, inputs?.resumeRefused]).toEqual([null, false]);
  });

  it("gives Paul's by-hand download nothing from a version that failed its check", async () => {
    const source = await importResume("a");
    await save(source, false, 1);
    expect(await readApplicationResumePdf(db, candidateId, applicationId)).toBeNull();
  });
});

it("blocks a pending generated file after a new formatted upload and also blocks legacy imports", async () => {
  const first = await importResume("a");
  await save(first, true, 1);
  const old = await readUsableTailoredResume(db, candidateId, jobId);
  if (old.kind !== "usable") throw new Error("missing fixture");
  const legacy = await importResume("b", "before.pdf");
  await save(legacy, true, 2);
  expect(await readUsableTailoredResume(db, candidateId, jobId)).toEqual({ kind: "none" });
  expect(await resumeLayoutCurrent(db, candidateId, applicationId, old.pdfSha256)).toBe(false);
  await importResume("b", "after.pdf", new TextEncoder().encode("%PDF-1.7 other"));
  expect(await resumeLayoutCurrent(db, candidateId, applicationId, old.pdfSha256)).toBe(false);
});

describe("original resume preference", () => {
  it("defaults to tailoring, scopes changes by candidate and serializes repeated settings", async () => {
    const other = CandidateId.parse((await seedApplication(db, "queued")).candidateId);
    expect(await readOriginalOnly(db, candidateId)).toBe(false);
    await setOriginalOnly(db, candidateId, false);
    await Promise.all([
      setOriginalOnly(db, candidateId, true),
      setOriginalOnly(db, candidateId, true),
    ]);
    expect(await readOriginalOnly(db, candidateId)).toBe(true);
    expect(await readOriginalOnly(db, other)).toBe(false);
    await setOriginalOnly(db, candidateId, false);
    expect(await readOriginalOnly(db, candidateId)).toBe(false);
    await setOriginalOnly(db, candidateId, true);
    const rows = await db
      .select({ payload: domainEvent.payload })
      .from(domainEvent)
      .where(eq(domainEvent.type, "profile.resume_mode_changed"))
      .orderBy(domainEvent.position);
    expect(rows.map((r) => r.payload)).toEqual([
      { originalOnly: true },
      { originalOnly: false },
      { originalOnly: true },
    ]);
  });

  it.each(["pdf", "docx"] as const)(
    "blocks old approvals and only allows the retained %s after switching modes",
    async (format) => {
      const bytes = new TextEncoder().encode("synthetic original");
      const sha = createHash("sha256").update(bytes).digest("hex");
      const source = await importResume("a", `upload.${format}`, bytes);
      await save(source, true, 1, { layout: "original", bytes, format });
      await save(source, true, 2, {
        layout: "edited",
        bytes: new TextEncoder().encode("synthetic edit"),
        format,
      });
      const edited = await readUsableTailoredResume(db, candidateId, jobId);
      if (edited.kind !== "usable") throw new Error("missing edited version");
      expect(await resumeLayoutCurrent(db, candidateId, applicationId, edited.pdfSha256)).toBe(
        true,
      );
      await setOriginalOnly(db, candidateId, true);
      const input = await readTailorInput(db, candidateId, jobId);
      if (!input.ok) throw new Error(input.error.kind);
      expect(input.value.originalOnly).toBe(true);
      expect(input.value.originalTextSha256).toBe("a".repeat(64));
      expect(input.value.original).toEqual({ bytes, format });
      expect(await readUsableTailoredResume(db, candidateId, jobId)).toEqual({ kind: "none" });
      expect(
        await readUsableTailoredResume(db, candidateId, jobId, { evenIfRefused: true }),
      ).toEqual({ kind: "none" });
      expect(await resumeLayoutCurrent(db, candidateId, applicationId, edited.pdfSha256)).toBe(
        false,
      );
      await save(source, true, 3, { layout: "original", bytes, format });
      expect(await readUsableTailoredResume(db, candidateId, jobId)).toMatchObject({
        kind: "usable",
        version: 3,
        pdfSha256: sha,
      });
      expect(await resumeLayoutCurrent(db, candidateId, applicationId, sha)).toBe(true);
      expect(await resumeLayoutCurrent(db, candidateId, applicationId, edited.pdfSha256)).toBe(
        false,
      );
      await removeActiveResume(db, { candidateId, sourceId: source });
      expect(await resumeLayoutCurrent(db, candidateId, applicationId, sha)).toBe(false);
      expect(await readTailorInput(db, candidateId, jobId)).toEqual({
        ok: false,
        error: { kind: "NoProfile" },
      });
    },
  );

  it("prevents generated files for text and legacy imports when the original is required", async () => {
    const source = await importResume("a");
    await save(source, true, 1);
    const generated = await readUsableTailoredResume(db, candidateId, jobId);
    if (generated.kind !== "usable") throw new Error("missing generated version");
    await setOriginalOnly(db, candidateId, true);
    expect(await readTailorInput(db, candidateId, jobId)).toEqual({
      ok: false,
      error: { kind: "NoProfile" },
    });
    expect(await readUsableTailoredResume(db, candidateId, jobId)).toEqual({ kind: "none" });
    expect(await resumeLayoutCurrent(db, candidateId, applicationId, generated.pdfSha256)).toBe(
      false,
    );
    await setOriginalOnly(db, candidateId, false);
    expect(await readUsableTailoredResume(db, candidateId, jobId)).toEqual(generated);
    expect(await resumeLayoutCurrent(db, candidateId, applicationId, generated.pdfSha256)).toBe(
      true,
    );
    await setOriginalOnly(db, candidateId, true);
    await importResume("b", "legacy.pdf");
    expect(await readTailorInput(db, candidateId, jobId)).toEqual({
      ok: false,
      error: { kind: "NoProfile" },
    });
  });
});
