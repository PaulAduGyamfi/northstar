import { randomUUID } from "node:crypto";
import { CandidateId, type PackageFacts } from "@northstar/domain";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { packagesWithExtraFiles, readApplicationFileView } from "./application-file-read.js";
import {
  APPLICATION_FILE_ADDED,
  extraFileFields,
  readApplicationFiles,
  setApplicationFile,
} from "./application-file-write.js";
import { approvalRequest } from "./approval-schema.js";
import { setContact } from "./contact-write.js";
import type { Db } from "./db.js";
import { type JobFormQuestion, jobForm } from "./job-form-schema.js";
import { saveJobForm } from "./job-form-write.js";
import { requestPackageApproval } from "./package-approval.js";
import { readPackageInputs } from "./package-read.js";
import { recordPackageNeedsHuman } from "./package-write.js";
import { readPipelineWork } from "./pipeline-state-read.js";
import { profileSource } from "./profile-schema.js";
import { writeProfileImport } from "./profile-write.js";
import { application, domainEvent, jobSource } from "./schema.js";
import { saveTailoredResume } from "./tailor-write.js";
import { createReusableTestDb, seedApplication } from "./test/pglite.js";

// Files Paul adds for one application's other upload fields (#794 item 11): stored as PDFs with
// an event per field, and taken into a package only when they are his file for that field.
// Synthetic data only.

let db: Db;
let close: () => Promise<void>;
let reset: () => Promise<void>;
let candidateId: CandidateId;
let applicationId: string;
let jobId: string;
let resumeSha = "";

beforeAll(async () => {
  ({ db, reset, close } = await createReusableTestDb());
});
afterAll(() => close());

// A form with a required transcript upload, an optional work sample, and the resume and cover
// letter uploads the adapter fills itself.
const FORM: JobFormQuestion[] = [
  {
    fieldName: "resume",
    label: "Resume/CV",
    required: true,
    kind: "file",
    choices: null,
    group: 0,
  },
  {
    fieldName: "cover_letter",
    label: "Cover letter",
    required: false,
    kind: "file",
    choices: null,
    group: 1,
  },
  {
    fieldName: "question_7",
    label: "Transcript",
    required: true,
    kind: "file",
    choices: null,
    group: 2,
  },
  {
    fieldName: "question_8",
    label: "Work sample",
    required: false,
    kind: "file",
    choices: null,
    group: 3,
  },
  {
    fieldName: "question_9",
    label: "Why us?",
    required: false,
    kind: "textarea",
    choices: null,
    group: 4,
  },
];
const CONTACT = { firstName: "Test", lastName: "Person", email: "test@example.com", phone: null };
const pdf = (text: string) => new TextEncoder().encode(`%PDF-1.7 ${text}`);

beforeEach(async () => {
  await reset();
  const seeded = await seedApplication(db, "queued");
  candidateId = CandidateId.parse(seeded.candidateId);
  applicationId = seeded.applicationId;
  jobId = seeded.jobId;
  await db.insert(jobSource).values({
    candidateId,
    jobId,
    url: "https://boards.greenhouse.io/example/jobs/4012345",
    method: "ats_api",
    ats: "greenhouse",
    atsPostingId: "4012345",
  });
  await saveJobForm(db, { candidateId, jobId, ats: "greenhouse", questions: FORM });
  await setContact(db, { candidateId, contact: CONTACT });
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
    pdf: pdf("resume"),
  });
  resumeSha = (await readPackageInputs(db, candidateId, applicationId))?.resume?.pdfSha256 ?? "";
});

const add = (fieldName: string, text: string, app = applicationId) =>
  setApplicationFile(db, { candidateId, applicationId: app, fieldName, bytes: pdf(text) });

describe("extraFileFields", () => {
  it("lists the form's upload fields but the resume's and cover letter's, in the form's order", () => {
    expect(extraFileFields(FORM)).toEqual([
      { fieldName: "question_7", label: "Transcript", required: true },
      { fieldName: "question_8", label: "Work sample", required: false },
    ]);
  });
});

describe("setApplicationFile", () => {
  it("stores a file for an upload field and reads it back as that field's file", async () => {
    const added = await add("question_7", "transcript");
    const files = await readApplicationFiles(db, candidateId, applicationId);
    expect({
      added: added.ok && added.saved,
      files: [...files].map(([field, f]) => [field, f.sha256 === (added.ok && added.sha256)]),
    }).toEqual({ added: true, files: [["question_7", true]] });
  });

  it("stores nothing new for the same file twice, and a newer file replaces the older one", async () => {
    await add("question_7", "first");
    const again = await add("question_7", "first");
    const newer = await add("question_7", "second");
    const files = await readApplicationFiles(db, candidateId, applicationId);
    const events = await db
      .select()
      .from(domainEvent)
      .where(eq(domainEvent.type, APPLICATION_FILE_ADDED));
    expect({
      again: again.ok && again.saved,
      current: files.get("question_7")?.sha256 === (newer.ok && newer.sha256),
      events: events.length,
    }).toEqual({ again: false, current: true, events: 2 });
  });

  it("keeps the event to the field, hash and size, never the file's text", async () => {
    await add("question_7", "my transcript");
    const [event] = await db
      .select({ payload: domainEvent.payload, reason: domainEvent.reason })
      .from(domainEvent)
      .where(eq(domainEvent.type, APPLICATION_FILE_ADDED));
    expect(Object.keys((event?.payload ?? {}) as object).sort()).toEqual([
      "byteSize",
      "fieldName",
      "sha256",
    ]);
    expect(JSON.stringify(event)).not.toContain("my transcript");
  });

  it("refuses the resume's or cover letter's field, a text field and a field the form doesn't have", async () => {
    const refused = await Promise.all(
      ["resume", "cover_letter", "question_9", "question_99"].map((f) => add(f, "x")),
    );
    expect(refused.map((r) => (r.ok ? "stored" : r.reason))).toEqual([
      "no_such_field",
      "no_such_field",
      "no_such_field",
      "no_such_field",
    ]);
  });

  it("refuses another candidate's application or one that isn't there", async () => {
    const other = await seedApplication(db, "queued");
    const theirs = await add("question_7", "x", other.applicationId);
    const missing = await add("question_7", "x", randomUUID());
    expect([theirs, missing]).toEqual([
      { ok: false, reason: "not_found" },
      { ok: false, reason: "not_found" },
    ]);
  });

  it("takes a file while the package is being made, but not once it waits for Paul", async () => {
    const at = async (status: "package_ready" | "awaiting_approval") => {
      await db.update(application).set({ status }).where(eq(application.id, applicationId));
      const r = await add("question_7", status);
      return r.ok ? "stored" : r.reason;
    };
    expect([await at("package_ready"), await at("awaiting_approval")]).toEqual([
      "stored",
      "not_open",
    ]);
  });

  it("refuses an application that already went out or closed", async () => {
    await db
      .update(application)
      .set({ status: "submitted" })
      .where(eq(application.id, applicationId));
    expect(await add("question_7", "x")).toEqual({ ok: false, reason: "not_open" });
  });

  it("wakes the starter for an application stopped for Paul", async () => {
    await recordPackageNeedsHuman(db, {
      candidateId,
      applicationId,
      reasons: { file_upload: 1 },
      basis: "a".repeat(64),
    });
    const before = (await readPipelineWork(db, candidateId)).toPrepare[0]?.resumeKey;
    await add("question_7", "transcript");
    const after = (await readPipelineWork(db, candidateId)).toPrepare[0]?.resumeKey;
    expect({ before, changed: after !== undefined && after !== before }).toEqual({
      before: undefined,
      changed: true,
    });
  });
});

describe("requestPackageApproval with extra files", () => {
  const pkg = (extraFiles?: { field: string; sha256: string }[]) => ({
    packageId: randomUUID(),
    applicationId,
    ats: "greenhouse",
    postingId: "4012345",
    applyUrl: "https://boards.greenhouse.io/example/jobs/4012345",
    contact: CONTACT,
    resume: { fileName: "Test-Person-resume.pdf", sha256: resumeSha },
    coverLetter: null,
    ...(extraFiles === undefined
      ? {}
      : {
          extraFiles: extraFiles.map((f, i) => ({
            field: f.field,
            file: { fileName: `Test-Person-file-${i + 1}.pdf`, sha256: f.sha256 },
          })),
        }),
    fields: {},
  });
  const request = (p: unknown) =>
    requestPackageApproval(db, {
      candidateId,
      package: p,
      claims: [],
      actor: "system",
      idempotencyKey: randomUUID(),
    });
  const refusedFields = async (p: unknown) => {
    const r = await request(p);
    return r.ok ? "filed" : r.error.kind === "InvalidRequest" ? r.error.fields : r.error.kind;
  };

  it("files a package sending Paul's file for its field, counting the file as new", async () => {
    const added = await add("question_7", "transcript");
    const sha = added.ok ? added.sha256 : "";
    const filed = await request(pkg([{ field: "question_7", sha256: sha }]));
    const [row] = await db.select({ facts: approvalRequest.facts }).from(approvalRequest);
    expect({
      filed: filed.ok,
      answers: (row?.facts as PackageFacts | null)?.answers,
    }).toEqual({ filed: true, answers: [{ source: "new", freeTextWords: 0 }] });
  });

  it("refuses a file that isn't Paul's for that field: another file, another field, or none added", async () => {
    const added = await add("question_7", "transcript");
    const sha = added.ok ? added.sha256 : "";
    expect([
      await refusedFields(pkg([{ field: "question_7", sha256: "c".repeat(64) }])),
      await refusedFields(pkg([{ field: "question_8", sha256: sha }])),
      await refusedFields(pkg([{ field: "resume", sha256: sha }])),
    ]).toEqual([["package.extraFiles"], ["package.extraFiles"], ["package.extraFiles"]]);
  });

  it("refuses a file for a field the package also fills with text", async () => {
    const added = await add("question_7", "transcript");
    const both = {
      ...pkg([{ field: "question_7", sha256: added.ok ? added.sha256 : "" }]),
      fields: { question_7: "some text" },
    };
    expect(await refusedFields(both)).toEqual(["package.extraFiles"]);
  });

  it("refuses a file for a field the job's current form no longer has", async () => {
    const added = await add("question_7", "transcript");
    await saveJobForm(db, {
      candidateId,
      jobId,
      ats: "greenhouse",
      questions: FORM.filter((q) => q.fieldName !== "question_7"),
    });
    const forms = await db.select().from(jobForm);
    expect({
      forms: forms.length,
      refused: await refusedFields(
        pkg([{ field: "question_7", sha256: added.ok ? added.sha256 : "" }]),
      ),
    }).toEqual({ forms: 2, refused: ["package.extraFiles"] });
  });
});

describe("readApplicationFileView", () => {
  it("lists the job's uploads with Paul's file for each, and whether one can still be added", async () => {
    await add("question_7", "transcript");
    const view = await readApplicationFileView(db, candidateId, applicationId);
    expect({
      open: view?.open,
      fields: view?.fields.map((f) => [f.fieldName, f.label, f.required, f.added !== null]),
    }).toEqual({
      open: true,
      fields: [
        ["question_7", "Transcript", true, true],
        ["question_8", "Work sample", false, false],
      ],
    });
  });

  it("says a file can't be added once the package waits, and reads another candidate's as none", async () => {
    await db
      .update(application)
      .set({ status: "awaiting_approval" })
      .where(eq(application.id, applicationId));
    const other = await seedApplication(db, "queued");
    expect([
      (await readApplicationFileView(db, candidateId, applicationId))?.open,
      await readApplicationFileView(db, candidateId, other.applicationId),
    ]).toEqual([false, null]);
  });
});

describe("packagesWithExtraFiles", () => {
  it("names each file a waiting package sends by its form label, and leaves out packages with none", async () => {
    const added = await add("question_7", "transcript");
    const withFile = await requestPackageApproval(db, {
      candidateId,
      package: {
        packageId: randomUUID(),
        applicationId,
        ats: "greenhouse",
        postingId: "4012345",
        applyUrl: "https://boards.greenhouse.io/example/jobs/4012345",
        contact: CONTACT,
        resume: { fileName: "Test-Person-resume.pdf", sha256: resumeSha },
        coverLetter: null,
        extraFiles: [
          {
            field: "question_7",
            file: { fileName: "Test-Person-file-1.pdf", sha256: added.ok ? added.sha256 : "" },
          },
        ],
        fields: {},
      },
      claims: [],
      actor: "system",
      idempotencyKey: randomUUID(),
    });
    const requestId = withFile.ok ? withFile.value.requestId : "";
    expect(await packagesWithExtraFiles(db, candidateId, [requestId, randomUUID()])).toEqual([
      { requestId, labels: ["Transcript"] },
    ]);
  });
});

describe("extra uploads on a general filler's page (NS-374 item 10)", () => {
  it("offers none from a stored generic page, and takes none", async () => {
    await saveJobForm(db, {
      candidateId,
      jobId,
      ats: "generic",
      questions: FORM.map((q) => ({ ...q, genericKind: q.kind, maxLength: null })),
    });
    const view = await readApplicationFileView(db, candidateId, applicationId);
    const refused = await add("question_7", "transcript");
    expect([view?.fields, refused]).toEqual([[], { ok: false, reason: "no_such_field" }]);
  });
});
