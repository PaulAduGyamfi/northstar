import { createHash, randomUUID } from "node:crypto";
import { ApplicationId, CandidateId } from "@northstar/domain";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  markAppliedByHand,
  readApplicationResume,
  readApplicationResumePdf,
} from "./by-hand-write.js";
import type { Db } from "./db.js";
import { recordPackageNeedsHuman } from "./package-write.js";
import { profileSource } from "./profile-schema.js";
import { writeProfileImport } from "./profile-write.js";
import { readEventsAfter } from "./read-events.js";
import { application } from "./schema.js";
import { saveTailoredResume } from "./tailor-write.js";
import { createTestDb, seedApplication } from "./test/pglite.js";
import { transitionApplication } from "./transition-application.js";

// Paul's "I applied" on a site he applies to himself, and the resume he uploads there (NS-393
// slice 2), on PGlite. Synthetic data only.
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
afterEach(() => close());

const stop = (reasons: Record<string, number>) =>
  recordPackageNeedsHuman(db, {
    candidateId,
    applicationId,
    reasons,
    basis: randomUUID().replaceAll("-", "").padEnd(64, "0"),
  });
const status = async () =>
  (
    await db
      .select({ status: application.status })
      .from(application)
      .where(eq(application.id, applicationId))
  )[0]?.status;
const submittedEvents = async () =>
  (await readEventsAfter(db, candidateId, 0n, 500)).filter(
    (e) => e.event.type === "application.submitted",
  );

describe("markAppliedByHand (NS-393 slice 2)", () => {
  it("moves a by-hand application to submitted as Paul's own handoff", async () => {
    await stop({ apply_by_hand: 1 });
    expect(await markAppliedByHand(db, candidateId, applicationId)).toEqual({
      ok: true,
      value: { replayed: false },
    });
    const [moved] = await submittedEvents();
    expect([await status(), moved?.event.actor, moved?.event.payload]).toEqual([
      "submitted",
      "user",
      {
        from: "queued",
        to: "submitted",
        submittedVia: "handoff",
        reasonCode: "applied_by_hand",
      },
    ]);
  });

  it("moves it once when Paul presses twice", async () => {
    await stop({ apply_by_hand: 1 });
    await markAppliedByHand(db, candidateId, applicationId);
    expect(await markAppliedByHand(db, candidateId, applicationId)).toEqual({
      ok: true,
      value: { replayed: true },
    });
    expect(await submittedEvents()).toHaveLength(1);
  });

  it("refuses a queued application Northstar is still preparing", async () => {
    expect(await markAppliedByHand(db, candidateId, applicationId)).toEqual({
      ok: false,
      error: { kind: "NotWaiting" },
    });
    expect(await status()).toBe("queued");
  });

  it("refuses when a newer stop for another reason followed the by-hand one", async () => {
    await stop({ apply_by_hand: 1 });
    await stop({ no_contact: 1 });
    expect(await markAppliedByHand(db, candidateId, applicationId)).toEqual({
      ok: false,
      error: { kind: "NotWaiting" },
    });
  });

  it("refuses one stopped for another reason", async () => {
    await stop({ no_contact: 1 });
    expect(await markAppliedByHand(db, candidateId, applicationId)).toEqual({
      ok: false,
      error: { kind: "NotWaiting" },
    });
  });

  it("refuses a by-hand stop that a later status move replaced", async () => {
    await stop({ apply_by_hand: 1 });
    await transitionApplication(db, {
      candidateId,
      applicationId: ApplicationId.parse(applicationId),
      from: "queued",
      to: "withdrawn",
      actor: "user",
      reason: "",
      inputsSummary: "",
      links: [],
      idempotencyKey: randomUUID(),
    });
    expect(await markAppliedByHand(db, candidateId, applicationId)).toEqual({
      ok: false,
      error: { kind: "NotWaiting" },
    });
  });

  // Robustness pass 2026-12-10 (#794): a form question Northstar couldn't answer is a way out too.
  it("moves an application stopped on a question Northstar can't fix now", async () => {
    await stop({ too_long: 1, not_a_choice: 1 });
    expect(await markAppliedByHand(db, candidateId, applicationId)).toEqual({
      ok: true,
      value: { replayed: false },
    });
    expect(await status()).toBe("submitted");
  });

  it("moves an application stopped on a choice question nothing stored answers", async () => {
    await stop({ no_choice_answer: 1 });
    expect(await markAppliedByHand(db, candidateId, applicationId)).toEqual({
      ok: true,
      value: { replayed: false },
    });
  });

  it("refuses a question stop a saved or typed answer can still clear, so nothing goes twice", async () => {
    await stop({ not_matched: 1, no_bank_answer: 1 });
    expect(await markAppliedByHand(db, candidateId, applicationId)).toEqual({
      ok: false,
      error: { kind: "NotWaiting" },
    });
  });

  it("refuses a question stop that a newer stop for another reason replaced", async () => {
    await stop({ missing_slot: 1 });
    await stop({ no_resume_file: 1 });
    expect(await markAppliedByHand(db, candidateId, applicationId)).toEqual({
      ok: false,
      error: { kind: "NotWaiting" },
    });
  });

  it("never moves another candidate's application", async () => {
    await stop({ apply_by_hand: 1 });
    const other = await seedApplication(db, "queued");
    expect(
      await markAppliedByHand(db, CandidateId.parse(other.candidateId), applicationId),
    ).toEqual({ ok: false, error: { kind: "NotFound" } });
    expect(await status()).toBe("queued");
  });
});

describe("transitionApplication's queued → submitted (NS-393 slice 2)", () => {
  const skip = (actor: "user" | "system", reasonCode?: "applied_by_hand") =>
    transitionApplication(db, {
      candidateId,
      applicationId: ApplicationId.parse(applicationId),
      from: "queued",
      to: "submitted",
      actor,
      reason: "",
      inputsSummary: "",
      links: [],
      idempotencyKey: randomUUID(),
      submittedVia: "handoff",
      ...(reasonCode ? { reasonCode } : {}),
    });

  it("refuses it to anyone but Paul, even on a by-hand stop", async () => {
    await stop({ apply_by_hand: 1 });
    expect(await skip("system", "applied_by_hand")).toEqual({
      ok: false,
      error: { kind: "NotAppliedByHand" },
    });
  });

  it("refuses it as anything but Paul's own handoff", async () => {
    await stop({ apply_by_hand: 1 });
    const res = await transitionApplication(db, {
      candidateId,
      applicationId: ApplicationId.parse(applicationId),
      from: "queued",
      to: "submitted",
      actor: "user",
      reason: "",
      inputsSummary: "",
      links: [],
      idempotencyKey: randomUUID(),
      submittedVia: "approved",
      reasonCode: "applied_by_hand",
    });
    expect(res).toEqual({ ok: false, error: { kind: "NotAppliedByHand" } });
  });

  it("refuses it without its reason code", async () => {
    await stop({ apply_by_hand: 1 });
    expect(await skip("user")).toEqual({ ok: false, error: { kind: "NotAppliedByHand" } });
  });
});

describe("readApplicationResumePdf (NS-393 slice 2)", () => {
  const PDF = new TextEncoder().encode("%PDF-1.7 synthetic");
  const tailor = async () => {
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
    const [source] = await db.select({ id: profileSource.id }).from(profileSource);
    await saveTailoredResume(db, {
      candidateId,
      jobId,
      profileSourceId: source?.id ?? "",
      resume: {},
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
      pdf: PDF,
    });
  };

  it("gives the job's newest tailored PDF", async () => {
    await tailor();
    expect(await readApplicationResumePdf(db, candidateId, applicationId)).toEqual(PDF);
  });

  it("gives the PDF with the hash its tailored version names (NS-523)", async () => {
    await tailor();
    expect(await readApplicationResume(db, candidateId, applicationId)).toEqual({
      bytes: PDF,
      pdfSha256: createHash("sha256").update(PDF).digest("hex"),
    });
  });

  it("gives nothing before the resume is tailored", async () => {
    expect(await readApplicationResumePdf(db, candidateId, applicationId)).toBeNull();
  });

  it("never gives another candidate's resume", async () => {
    await tailor();
    const other = await seedApplication(db, "queued");
    expect(
      await readApplicationResumePdf(db, CandidateId.parse(other.candidateId), applicationId),
    ).toBeNull();
  });
});
