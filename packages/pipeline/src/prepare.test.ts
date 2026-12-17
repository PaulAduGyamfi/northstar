import { randomUUID } from "node:crypto";
import {
  answerContentSha256,
  applicationPackageSchema,
  approvalSchema,
  canPrepareAgain,
  type Db,
  decideApprovals,
  fileAnswerDraft,
  type JobFormQuestion,
  listPendingApprovals,
  profileSchema,
  readApplicationTag,
  readCoverLetterTarget,
  readEventsAfter,
  readPackageInputs,
  readPipelineState,
  readPipelineWork,
  recordTailorRefused,
  requestApproval,
  requestPackageApproval,
  requeueKey,
  requeueTurnedDown,
  saveApplicationAnswer,
  saveApprovedAnswer,
  saveDraftedCoverLetter,
  saveJobForm,
  saveTailoredResume,
  schema,
  setApplicationFile,
  setContact,
  setCoverLetter,
  setPlainEmail,
  setProfileSetting,
  transitionApplication,
  writeProfileImport,
} from "@northstar/db";
import { createTestDb, seedApplication, setGateClock } from "@northstar/db/testing";
import { ApplicationId, CandidateId, type ContactDetails, UNDO_WINDOW_MS } from "@northstar/domain";
import { type ConfirmedMatch, matchQuestion } from "@northstar/profile";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { type Assembled, type DraftableQuestion, fieldAnswerId } from "./assemble.js";
import { type CoverLetterDrafterPorts, draftLetterForApplication } from "./cover-letter.js";
import { filePackage, ownAnswers } from "./file.js";
import {
  draftableForApplication,
  missingSettingsForApplication,
  packageIdFor,
  preparePackage,
  resumeFileName,
} from "./prepare.js";

// The package caller (NS-227 slice 6) on the real write paths (PGlite). Synthetic data only.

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

const CONTACT: ContactDetails = {
  firstName: "Test",
  lastName: "Person",
  email: "test@example.com",
  phone: null,
};

// One required factual question the settings answer, after Greenhouse's standard fields.
const SPONSORSHIP: JobFormQuestion = {
  fieldName: "question_1",
  label: "Will you now or in the future require visa sponsorship?",
  required: true,
  kind: "select",
  choices: [
    { label: "Yes", value: "1" },
    { label: "No", value: "0" },
  ],
  group: 2,
};
const STANDARD: JobFormQuestion[] = [
  {
    fieldName: "first_name",
    label: "First Name",
    required: true,
    kind: "text",
    choices: null,
    group: 0,
  },
  {
    fieldName: "resume",
    label: "Resume/CV",
    required: true,
    kind: "file",
    choices: null,
    group: 1,
  },
];

// A form's cover letter field (NS-390): a file, required or not.
const LETTER_FIELD = (required: boolean): JobFormQuestion => ({
  fieldName: "cover_letter",
  label: "Cover Letter",
  required,
  kind: "file",
  choices: null,
  group: 5,
});
const LETTER = new TextEncoder().encode("%PDF-1.7 synthetic letter");

// The packages stored behind Gate requests, oldest first.
async function storedPackages() {
  return (
    await db
      .select({ pkg: applicationPackageSchema.applicationPackage.package })
      .from(applicationPackageSchema.applicationPackage)
  ).map((r) => r.pkg);
}

// Everything a complete package needs: a Greenhouse source, the form, contact, a setting and a
// tailored resume with its PDF.
async function complete(form: JobFormQuestion[] = [...STANDARD, SPONSORSHIP]): Promise<void> {
  await db.insert(schema.jobSource).values({
    candidateId,
    jobId,
    url: "https://boards.greenhouse.io/globex/jobs/4012345",
    method: "ats_api",
    ats: "greenhouse",
    atsPostingId: "4012345",
  });
  await saveJobForm(db, { candidateId, jobId, ats: "greenhouse", questions: form });
  await setContact(db, { candidateId, contact: CONTACT });
  await setProfileSetting(db, { candidateId, field: "needs_sponsorship", value: "no" });
  await tailor();
}

async function tailor(): Promise<void> {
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
  const [source] = await db
    .select({ id: profileSchema.profileSource.id })
    .from(profileSchema.profileSource);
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
    pdf: new TextEncoder().encode("%PDF-1.7 synthetic"),
  });
}

const prepare = () => preparePackage(db, { candidateId, applicationId });
const status = async () =>
  (await readPackageInputs(db, candidateId, applicationId))?.application.status;
const needsYou = async () =>
  (await readEventsAfter(db, candidateId, 0n, 500)).filter(
    (e) => e.event.type === "package.needs_human",
  );

// A run that filed its package and then died before awaiting_approval: a trigger refuses that one
// move, the run throws, and the trigger is dropped again.
async function crashBeforeAwaitingApproval(): Promise<void> {
  const pg = (db as unknown as { $client: { exec(q: string): Promise<unknown> } }).$client;
  await pg.exec(`
    create function test_crash() returns trigger language plpgsql as $$
    begin raise exception 'test crash'; end $$;
    create trigger test_crash before update on application for each row
      when (new.status = 'awaiting_approval') execute function test_crash();`);
  const crashed = await prepare().then(
    () => false,
    () => true,
  );
  await pg.exec("drop trigger test_crash on application; drop function test_crash();");
  if (!crashed || (await status()) !== "package_ready") throw new Error("the crash didn't happen");
}

// A crash while filing: the round opened (package_ready) but the Gate request rolled back.
async function crashBeforeFiling(): Promise<void> {
  const pg = (db as unknown as { $client: { exec(q: string): Promise<unknown> } }).$client;
  await pg.exec(`
    create function test_crash() returns trigger language plpgsql as $$
    begin raise exception 'test crash'; end $$;
    create trigger test_crash before insert on approval_request for each row
      execute function test_crash();`);
  const crashed = await prepare().then(
    () => false,
    () => true,
  );
  await pg.exec("drop trigger test_crash on approval_request; drop function test_crash();");
  if (!crashed || (await status()) !== "package_ready") throw new Error("the crash didn't happen");
  if ((await listPendingApprovals(db, candidateId)).length !== 0) throw new Error("it filed");
}

// A database handle that records each package given to an `application_package` insert, inside
// any transaction, and otherwise behaves as `inner`.
function recording(inner: Db, sink: unknown[]): Db {
  const table = applicationPackageSchema.applicationPackage;
  return new Proxy(inner, {
    get(target, prop) {
      if (prop === "transaction") {
        return (run: (tx: Db) => Promise<unknown>, config?: unknown) =>
          (
            target.transaction as (r: (tx: Db) => Promise<unknown>, c?: unknown) => Promise<unknown>
          )((tx) => run(recording(tx, sink)), config);
      }
      if (prop === "insert") {
        return (into: unknown) => {
          const builder = (target.insert as (t: unknown) => object)(into);
          if (into !== table) return builder;
          return new Proxy(builder, {
            get(b, key) {
              const value = Reflect.get(b, key, b) as unknown;
              if (key === "values" && typeof value === "function") {
                return (row: { package: unknown }) => {
                  sink.push(row.package);
                  return (value as (r: unknown) => unknown).call(b, row);
                };
              }
              return typeof value === "function" ? value.bind(b) : value;
            },
          });
        };
      }
      const value = Reflect.get(target, prop, target) as unknown;
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
}

// The reason codes of the application's package_ready → queued moves, oldest first.
async function requeueReasons(): Promise<unknown[]> {
  return (await readEventsAfter(db, candidateId, 0n, 500))
    .filter((e) => e.event.aggregate === `application:${applicationId}`)
    .map((e) => e.event.payload as { from?: string; to?: string; reasonCode?: string })
    .filter((p) => p.from === "package_ready" && p.to === "queued")
    .map((p) => p.reasonCode);
}

describe("packageIdFor and resumeFileName", () => {
  it("gives the same version 8 id for the same application, round and content, and another otherwise", () => {
    const a = packageIdFor(applicationId, 0, "a".repeat(64));
    expect([
      a === packageIdFor(applicationId, 0, "a".repeat(64)),
      a === packageIdFor(applicationId, 0, "b".repeat(64)),
      a === packageIdFor(applicationId, 1, "a".repeat(64)),
      /^[0-9a-f]{8}-[0-9a-f]{4}-8[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(a),
    ]).toEqual([true, false, false, true]);
  });

  it("names the resume after Paul in plain characters, or plainly when the name has none", () => {
    expect([
      resumeFileName({ firstName: "Test", lastName: "Person" }),
      resumeFileName({ firstName: "José Luis", lastName: "O'Brien" }),
      resumeFileName({ firstName: "Renée", lastName: "Müller" }),
      resumeFileName({ firstName: "李", lastName: "明" }),
      resumeFileName({ firstName: "A".repeat(150), lastName: "B" }).endsWith("-B-resume.pdf"),
    ]).toEqual([
      "Test-Person-resume.pdf",
      "Jose-Luis-O-Brien-resume.pdf",
      "Renee-Muller-resume.pdf",
      "resume.pdf",
      true,
    ]);
  });
});

describe("preparePackage", () => {
  it("files a complete package with the Gate and moves the application to awaiting_approval", async () => {
    await complete();
    const result = await prepare();
    const pending = await listPendingApprovals(db, candidateId);
    expect([
      result.kind,
      await status(),
      pending.map((p) => [p.kind, p.subject.startsWith("application_package:")]),
    ]).toEqual(["filed", "awaiting_approval", [["application_package", true]]]);
  });

  it("gives the filed package's hash, which readPipelineState finds for the newest round", async () => {
    await complete();
    const before = await readPipelineState(db, candidateId, applicationId);
    const result = await prepare();
    const after = await readPipelineState(db, candidateId, applicationId);
    expect([
      before?.packageSha256,
      after?.status,
      result.kind === "filed" && /^[0-9a-f]{64}$/.test(result.packageSha256),
      result.kind === "filed" && after?.packageSha256 === result.packageSha256,
    ]).toEqual([null, "awaiting_approval", true, true]);
  });

  it("puts the application's tagged address on the package, and a crashed round's rerun keeps it", async () => {
    await complete();
    await crashBeforeAwaitingApproval();
    const tag = await readApplicationTag(db, candidateId, applicationId);
    await prepare();
    const emails = (
      await db
        .select({ pkg: applicationPackageSchema.applicationPackage.package })
        .from(applicationPackageSchema.applicationPackage)
    ).map((r) => r.pkg.contact.email);
    expect([
      typeof tag === "string" && /^[a-z2-7]{6}$/.test(tag),
      emails,
      await readApplicationTag(db, candidateId, applicationId),
    ]).toEqual([true, [`test+ns-${tag}@example.com`], tag]);
  });

  it("sends Paul's plain stored address, with no tag, while he chose it, and the Gate files it", async () => {
    await complete();
    await setPlainEmail(db, { candidateId, on: true });
    const result = await prepare();
    const emails = (
      await db
        .select({ pkg: applicationPackageSchema.applicationPackage.package })
        .from(applicationPackageSchema.applicationPackage)
    ).map((r) => r.pkg.contact.email);
    expect([result.kind, emails, await readApplicationTag(db, candidateId, applicationId)]).toEqual(
      ["filed", ["test@example.com"], null],
    );
  });

  it("files nothing new on a rerun: the application is no longer queued", async () => {
    await complete();
    await prepare();
    expect([await prepare(), (await listPendingApprovals(db, candidateId)).length]).toEqual([
      { kind: "refused", reason: "not_queued" },
      1,
    ]);
  });

  it("finishes a run that crashed after filing, replaying the same Gate request", async () => {
    await complete();
    await crashBeforeAwaitingApproval();
    const result = await prepare();
    expect([
      result.kind === "filed" && [result.replayed, result.autoApproved, result.decision],
      await status(),
      (await listPendingApprovals(db, candidateId)).length,
    ]).toEqual([[true, false, null], "awaiting_approval", 1]);
  });

  it("reports a crashed round's request Paul rejected meanwhile as rejected, never auto-approved", async () => {
    await complete();
    await crashBeforeAwaitingApproval();
    const [pending] = await listPendingApprovals(db, candidateId);
    await decideApprovals(db, {
      candidateId,
      requestIds: [pending?.requestId ?? ""],
      decision: "reject",
      reason: "not this one",
    });
    const result = await prepare();
    expect(
      result.kind === "filed" && [result.replayed, result.autoApproved, result.decision],
    ).toEqual([true, false, "rejected"]);
  });

  it("moves a crashed round that filed on with its own package when the inputs changed since, filing nothing new", async () => {
    await complete();
    await crashBeforeAwaitingApproval();
    const [filed] = await listPendingApprovals(db, candidateId);
    await setProfileSetting(db, { candidateId, field: "needs_sponsorship", value: "yes" });
    const result = await prepare();
    const pending = await listPendingApprovals(db, candidateId);
    expect([
      result.kind,
      await status(),
      pending.map((p) => p.requestId),
      result.kind === "resumed" && filed?.subject === `application_package:${result.packageId}`,
    ]).toEqual(["resumed", "awaiting_approval", [filed?.requestId], true]);
  });

  it("requeues a crashed round that never filed when the inputs changed since, and files a fresh round", async () => {
    await complete();
    await crashBeforeFiling();
    await setProfileSetting(db, { candidateId, field: "needs_sponsorship", value: "yes" });
    const result = await prepare();
    const pending = await listPendingApprovals(db, candidateId);
    expect([
      result.kind,
      await status(),
      pending.length,
      result.kind === "filed" && pending[0]?.subject === `application_package:${result.packageId}`,
      await requeueReasons(),
    ]).toEqual(["filed", "awaiting_approval", 1, true, ["inputs_changed"]]);
  });

  it("refuses a late filing of the round that was sent back, keeping the fresh round alone", async () => {
    await complete();
    // A run still holding the old round (an attempt past its timeout): its package as it built it,
    // recorded as the filing stores it, and that store made to fail so the round stays unfiled.
    const built: unknown[] = [];
    const pg = (db as unknown as { $client: { exec(q: string): Promise<unknown> } }).$client;
    await pg.exec(`
      create function test_crash() returns trigger language plpgsql as $$
      begin raise exception 'test crash'; end $$;
      create trigger test_crash before insert on application_package for each row
        execute function test_crash();`);
    await preparePackage(recording(db, built), { candidateId, applicationId }).catch(
      () => undefined,
    );
    await pg.exec("drop trigger test_crash on application_package; drop function test_crash();");
    const [stale] = built;
    await setProfileSetting(db, { candidateId, field: "needs_sponsorship", value: "yes" });
    await prepare();
    const late = await requestPackageApproval(db, {
      candidateId,
      package: stale,
      claims: [],
      actor: "system",
      idempotencyKey: `package:${(stale as { packageId: string }).packageId}`,
    });
    expect([late, (await listPendingApprovals(db, candidateId)).length]).toEqual([
      { ok: false, error: { kind: "InvalidRequest", fields: ["package.packageId"] } },
      1,
    ]);
  });

  it("requeues a never-filed round once when run twice", async () => {
    await complete();
    await crashBeforeFiling();
    await setProfileSetting(db, { candidateId, field: "needs_sponsorship", value: "yes" });
    await prepare();
    await prepare();
    expect([(await listPendingApprovals(db, candidateId)).length, await requeueReasons()]).toEqual([
      1,
      ["inputs_changed"],
    ]);
  });

  it("files a new package in the next round after a rejection, even for the same content", async () => {
    await complete();
    const first = await prepare();
    const [pending] = await listPendingApprovals(db, candidateId);
    await decideApprovals(db, {
      candidateId,
      requestIds: [pending?.requestId ?? ""],
      decision: "reject",
      reason: "not this one",
    });
    await transitionApplication(db, {
      candidateId,
      applicationId: ApplicationId.parse(applicationId),
      from: "awaiting_approval",
      to: "queued",
      actor: "system",
      reason: "",
      inputsSummary: "",
      links: [],
      idempotencyKey: `application:${applicationId}:test:requeued`,
    });
    const second = await prepare();
    expect([
      second.kind === "filed" && [second.replayed, second.decision],
      first.kind === "filed" && second.kind === "filed" && first.packageId !== second.packageId,
      await status(),
      (await listPendingApprovals(db, candidateId)).length,
    ]).toEqual([[false, null], true, "awaiting_approval", 1]);
  });

  it("refuses an unknown application and one that isn't queued", async () => {
    const sent = await seedApplication(db, "submitted");
    expect([
      await preparePackage(db, {
        candidateId,
        applicationId: "00000000-0000-4000-8000-000000000001",
      }),
      await preparePackage(db, {
        candidateId: CandidateId.parse(sent.candidateId),
        applicationId: sent.applicationId,
      }),
    ]).toEqual([
      { kind: "refused", reason: "not_found" },
      { kind: "refused", reason: "not_queued" },
    ]);
  });

  it("lists every missing input as a reason, files nothing and stays queued", async () => {
    expect([
      await prepare(),
      await status(),
      (await listPendingApprovals(db, candidateId)).length,
    ]).toEqual([
      {
        kind: "needs_human",
        reasons: { no_ats_source: 1, no_contact: 1, no_form: 1, no_resume_file: 1 },
        recorded: true,
      },
      "queued",
      0,
    ]);
  });

  it("stops before filing when the form requires a phone and Paul has none", async () => {
    await complete([
      ...STANDARD,
      { fieldName: "phone", label: "Phone", required: true, kind: "text", choices: null, group: 3 },
      SPONSORSHIP,
    ]);
    expect([await prepare(), (await listPendingApprovals(db, candidateId)).length]).toEqual([
      { kind: "needs_human", reasons: { no_phone: 1 }, recorded: true },
      0,
    ]);
  });

  it("stops before filing when the form requires an upload Northstar can't fill", async () => {
    await complete([
      ...STANDARD,
      SPONSORSHIP,
      {
        fieldName: "question_9",
        label: "Writing sample",
        required: true,
        kind: "file",
        choices: null,
        group: 4,
      },
    ]);
    expect([await prepare(), (await listPendingApprovals(db, candidateId)).length]).toEqual([
      { kind: "needs_human", reasons: { file_upload: 1 }, recorded: true },
      0,
    ]);
  });

  it("sends the file Paul added for a required upload, named by number, once he adds it (#794 item 11)", async () => {
    const writing: JobFormQuestion = {
      fieldName: "question_9",
      label: "Writing sample",
      required: true,
      kind: "file",
      choices: null,
      group: 4,
    };
    await complete([...STANDARD, SPONSORSHIP, writing]);
    const before = await prepare();
    const added = await setApplicationFile(db, {
      candidateId,
      applicationId,
      fieldName: "question_9",
      bytes: new TextEncoder().encode("%PDF-1.7 synthetic sample"),
    });
    const after = await prepare();
    expect([before, after.kind, (await storedPackages()).map((p) => p.extraFiles)]).toEqual([
      { kind: "needs_human", reasons: { file_upload: 1 }, recorded: true },
      "filed",
      [
        [
          {
            field: "question_9",
            file: { fileName: "Test-Person-file-1.pdf", sha256: added.ok ? added.sha256 : "" },
          },
        ],
      ],
    ]);
  });

  it("puts required uploads first, so the package's limit never leaves one out", async () => {
    const upload = (n: number, required: boolean): JobFormQuestion => ({
      fieldName: `question_${100 + n}`,
      label: `Upload ${n}`,
      required,
      kind: "file",
      choices: null,
      group: 10 + n,
    });
    // Five optional uploads come first on the form, then a required one.
    const uploads = [1, 2, 3, 4, 5].map((n) => upload(n, false)).concat(upload(6, true));
    await complete([...STANDARD, SPONSORSHIP, ...uploads]);
    for (const u of uploads) {
      await setApplicationFile(db, {
        candidateId,
        applicationId,
        fieldName: u.fieldName,
        bytes: new TextEncoder().encode(`%PDF-1.7 synthetic ${u.fieldName}`),
      });
    }
    const result = await prepare();
    const sent = (await storedPackages()).map((p) =>
      (p as { extraFiles?: { field: string }[] }).extraFiles?.map((f) => f.field),
    );
    expect([result.kind, sent]).toEqual([
      "filed",
      [["question_106", "question_101", "question_102", "question_103", "question_104"]],
    ]);
  });

  it("sends no extra files and keeps the package's shape when Paul added none", async () => {
    await complete();
    await prepare();
    expect((await storedPackages()).map((p) => Object.hasOwn(p as object, "extraFiles"))).toEqual([
      false,
    ]);
  });

  it("sends Paul's own cover letter, named after him, to a form that requires one (NS-390)", async () => {
    await complete([...STANDARD, LETTER_FIELD(true), SPONSORSHIP]);
    const before = await prepare();
    const { sha256 } = await setCoverLetter(db, { candidateId, bytes: LETTER });
    const after = await prepare();
    expect([before, after.kind, (await storedPackages()).map((p) => p.coverLetter)]).toEqual([
      { kind: "needs_human", reasons: { cover_letter: 1 }, recorded: true },
      "filed",
      [{ fileName: "Test-Person-cover-letter.pdf", sha256 }],
    ]);
  });

  it("sends the letter Northstar drafted for the application when Paul has none (NS-390)", async () => {
    await complete([...STANDARD, LETTER_FIELD(true), SPONSORSHIP]);
    const before = await prepare();
    const { sha256 } = await saveDraftedCoverLetter(db, {
      candidateId,
      applicationId,
      draft: { paragraphs: [], followUps: [] },
      letterText: "Dear hiring team,",
      evidenceIds: [],
      promptVersion: "v1",
      pdf: new TextEncoder().encode("%PDF-1.7 drafted"),
    });
    const after = await prepare();
    expect([before.kind, after.kind, (await storedPackages()).map((p) => p.coverLetter)]).toEqual([
      "needs_human",
      "filed",
      [{ fileName: "Test-Person-cover-letter.pdf", sha256 }],
    ]);
  });

  it("drafts a letter once with the stored readers, and the next package sends it (NS-390)", async () => {
    await complete([...STANDARD, LETTER_FIELD(true), SPONSORSHIP]);
    const stopped = await prepare();
    let asked = 0;
    const ports: CoverLetterDrafterPorts = {
      inputs: () => readPackageInputs(db, candidateId, applicationId),
      target: () => readCoverLetterTarget(db, candidateId, applicationId),
      evidence: async () => ({ items: [], voiceGuide: "", avoid: [] }),
      draft: async () => {
        asked++;
        return {
          kind: "drafted" as const,
          draft: {
            paragraphs: [
              { sentences: [{ text: "I ran the release.", cites: [{ id: "a", quote: "Ran" }] }] },
            ],
            followUps: [],
          },
          evidence: ["a"],
          record: {} as never,
        };
      },
      save: (letter) => saveDraftedCoverLetter(db, { ...letter, candidateId, applicationId }),
    };
    const drafted = await draftLetterForApplication(ports);
    const again = await draftLetterForApplication(ports);
    const filed = await prepare();
    const sha = (await readPackageInputs(db, candidateId, applicationId))?.coverLetterSha256;
    expect([
      stopped.kind,
      drafted,
      again,
      asked,
      filed.kind,
      (await storedPackages()).map((p) => p.coverLetter),
    ]).toEqual([
      "needs_human",
      { kind: "drafted", saved: true },
      { kind: "not_needed" },
      1,
      "filed",
      [{ fileName: "Test-Person-cover-letter.pdf", sha256: sha }],
    ]);
  });

  it("stops for Paul when the form asks only for a pasted cover letter, sending no file (NS-390)", async () => {
    await complete([
      ...STANDARD,
      { ...LETTER_FIELD(true), fieldName: "cover_letter_text", kind: "textarea" },
      SPONSORSHIP,
    ]);
    await setCoverLetter(db, { candidateId, bytes: LETTER });
    expect([await prepare(), (await storedPackages()).length]).toEqual([
      { kind: "needs_human", reasons: { cover_letter: 1 }, recorded: true },
      0,
    ]);
  });

  it("never sends Paul's cover letter to a form that only offers a place for one (NS-390)", async () => {
    await complete([...STANDARD, LETTER_FIELD(false), SPONSORSHIP]);
    await setCoverLetter(db, { candidateId, bytes: LETTER });
    expect([(await prepare()).kind, (await storedPackages()).map((p) => p.coverLetter)]).toEqual([
      "filed",
      [null],
    ]);
  });

  it("shows all six choices, wakes the queue and files the confirmed answers", async () => {
    const fields = Array.from({ length: 6 }, (_, i) => ({
      ...SPONSORSHIP,
      fieldName: `question_${i + 10}`,
      group: i + 10,
      label: `Can you join team ${i + 1}?`,
    }));
    await complete([...STANDARD, ...fields]);
    const ids = { candidateId, applicationId };
    expect(await prepare()).toMatchObject({
      kind: "needs_human",
      reasons: { no_choice_answer: 6 },
    });
    const manual = () => draftableForApplication(db, ids, { manual: true });
    expect(await draftableForApplication(db, ids)).toEqual([]);
    const prompts = await manual();
    expect(prompts.map((p) => p.question)).toEqual(fields.map((f) => f.label));
    const key = async () =>
      (await readPipelineWork(db, candidateId, applicationId)).toPrepare[0]?.resumeKey;
    let last = await key();
    for (const [index, prompt] of prompts.entries()) {
      if (index === 5) expect(await manual()).toEqual([prompt]);
      expect(prompt.options).toEqual(["Yes", "No"]);
      const { fieldName, canonicalId, question } = prompt;
      expect(
        await saveApplicationAnswer(db, {
          ...ids,
          fieldName,
          canonicalId,
          question,
          text: "No",
          draftCanonicalId: canonicalId,
        }),
      ).toBeTruthy();
      const next = await key();
      expect(next).toBeTruthy();
      expect(next).not.toBe(last);
      last = next;
    }
    expect(await manual()).toEqual([]);
    expect((await prepare()).kind).toBe("filed");
    const [pkg] = await storedPackages();
    expect(pkg?.fields).toEqual(Object.fromEntries(fields.map((f) => [f.fieldName, "No"])));
  });

  it("asks again if the choices change even when the saved label remains", async () => {
    const field = { ...SPONSORSHIP, label: "Are you willing to relocate?" };
    await complete([...STANDARD, field]);
    const ids = { candidateId, applicationId };
    const manual = () => draftableForApplication(db, ids, { manual: true });
    const [prompt] = await manual();
    if (!prompt) throw new Error("missing choice");
    const { fieldName, canonicalId, question } = prompt;
    await saveApplicationAnswer(db, {
      ...ids,
      fieldName,
      canonicalId,
      question,
      text: "No",
      draftCanonicalId: canonicalId,
    });
    expect(await manual()).toEqual([]);
    await saveJobForm(db, {
      candidateId,
      jobId,
      ats: "greenhouse",
      questions: [
        ...STANDARD,
        { ...field, choices: [...(field.choices ?? []), { label: "Maybe", value: "2" }] },
      ],
    });
    const [updated] = await manual();
    expect(updated?.options).toEqual(["Yes", "No", "Maybe"]);
    expect(updated?.canonicalId).not.toEqual(canonicalId);
    expect((await prepare()).kind).toBe("needs_human");
  });

  it("finds the same draftable questions read-only, and none once the package isn't queued", async () => {
    await complete([
      ...STANDARD,
      SPONSORSHIP,
      {
        fieldName: "question_2",
        label: "Why do you want to work here?",
        required: true,
        kind: "textarea",
        choices: null,
        group: 5,
      },
    ]);
    const before = (await readEventsAfter(db, candidateId, 0n, 500)).length;
    const found = await draftableForApplication(db, { candidateId, applicationId });
    const after = (await readEventsAfter(db, candidateId, 0n, 500)).length;
    expect([found.map((q) => [q.fieldName, q.canonicalId]), after - before]).toEqual([
      [["question_2", "why-this-company"]],
      0,
    ]);
  });

  it("names each missing factual answer once by its key, read-only (#794)", async () => {
    const relocate = (fieldName: string): JobFormQuestion => ({
      fieldName,
      label: "Are you willing to relocate?",
      required: true,
      kind: "select",
      choices: [
        { label: "Yes", value: "1" },
        { label: "No", value: "0" },
      ],
      group: 3,
    });
    await complete([...STANDARD, SPONSORSHIP, relocate("question_2"), relocate("question_3")]);
    const before = (await readEventsAfter(db, candidateId, 0n, 500)).length;
    const found = await missingSettingsForApplication(db, { candidateId, applicationId });
    const after = (await readEventsAfter(db, candidateId, 0n, 500)).length;
    expect([found, after - before]).toEqual([
      [{ field: "willing_to_relocate", reason: "no_setting" }],
      0,
    ]);
  });

  it("names no missing answer once the application isn't queued", async () => {
    await complete([
      ...STANDARD,
      SPONSORSHIP,
      {
        fieldName: "question_2",
        label: "Are you willing to relocate?",
        required: true,
        kind: "select",
        choices: [
          { label: "Yes", value: "1" },
          { label: "No", value: "0" },
        ],
        group: 3,
      },
    ]);
    await transitionApplication(db, {
      candidateId,
      applicationId: ApplicationId.parse(applicationId),
      from: "queued",
      to: "withdrawn",
      actor: "user",
      reason: "",
      inputsSummary: "",
      links: [],
      idempotencyKey: `application:${applicationId}:test:withdrawn`,
    });
    expect(await missingSettingsForApplication(db, { candidateId, applicationId })).toEqual([]);
  });

  it("names no missing answer when the package would build", async () => {
    await complete();
    expect(await missingSettingsForApplication(db, { candidateId, applicationId })).toEqual([]);
  });

  it("tells the drafter which questions it may draft, keeping the result as it was", async () => {
    await complete([
      ...STANDARD,
      SPONSORSHIP,
      {
        fieldName: "question_2",
        label: "Why do you want to work here?",
        required: true,
        kind: "textarea",
        choices: null,
        group: 5,
      },
    ]);
    const told: unknown[] = [];
    const result = await preparePackage(db, { candidateId, applicationId }, (qs) =>
      told.push(...qs.map((x) => [x.fieldName, x.canonicalId])),
    );
    expect([result, told]).toEqual([
      { kind: "needs_human", reasons: { no_bank_answer: 1 }, recorded: true },
      [["question_2", "why-this-company"]],
    ]);
  });

  it("names an unanswered question's reason, and records the line once for the same inputs", async () => {
    await complete([
      ...STANDARD,
      SPONSORSHIP,
      {
        fieldName: "question_2",
        label: "Why do you want to work here?",
        required: true,
        kind: "textarea",
        choices: null,
        group: 5,
      },
    ]);
    const first = await prepare();
    const second = await prepare();
    expect([first, second, (await needsYou()).length]).toEqual([
      { kind: "needs_human", reasons: { no_bank_answer: 1 }, recorded: true },
      { kind: "needs_human", reasons: { no_bank_answer: 1 }, recorded: false },
      1,
    ]);
  });
});

describe("a refused tailoring (NS-403)", () => {
  it("stops with invalid_resume, never an older stored version, after a refused page", async () => {
    await complete();
    const [source] = await db
      .select({ id: profileSchema.profileSource.id })
      .from(profileSchema.profileSource);
    await recordTailorRefused(db, {
      candidateId,
      jobId,
      profileSourceId: source?.id ?? "",
      pageSha256: "c".repeat(64),
      failures: 1,
    });
    expect(await prepare()).toEqual({
      kind: "needs_human",
      reasons: { invalid_resume: 1 },
      recorded: true,
    });
    expect(await listPendingApprovals(db, candidateId)).toEqual([]);
  });

  it("moves a crashed round that was filed on to To approve, even once its resume was refused", async () => {
    await complete();
    await crashBeforeAwaitingApproval();
    const [source] = await db
      .select({ id: profileSchema.profileSource.id })
      .from(profileSchema.profileSource);
    await recordTailorRefused(db, {
      candidateId,
      jobId,
      profileSourceId: source?.id ?? "",
      pageSha256: "d".repeat(64),
      failures: 1,
    });
    const result = await prepare();
    expect([result.kind, await status()]).toEqual(["resumed", "awaiting_approval"]);
  });
});

// "Prepare it again" (NS-293, supersedes #474): Paul sends a turned-down application back to be
// prepared, by hand only. A turned-down package is never filed again as it was: its Gate request
// stays rejected, and a new round is a new package under a new id.
describe("requeueTurnedDown (NS-293)", () => {
  const PAST_UNDO = () => new Date(Date.now() + 10 * 60_000);
  const reject = async () => {
    const [pending] = await listPendingApprovals(db, candidateId);
    const requestId = pending?.requestId ?? "";
    await decideApprovals(db, {
      candidateId,
      requestIds: [requestId],
      decision: "reject",
      reason: "not this one",
    });
    return requestId;
  };
  const requeue = () => requeueTurnedDown(db, candidateId, applicationId);
  const queuedMoves = async () =>
    (await readEventsAfter(db, candidateId, 0n, 500))
      .filter((e) => e.event.type === "application.queued")
      .map((e) => [e.event.actor, e.event.payload.reasonCode ?? null]);

  it("never files a turned-down package again: its round stays shut until Paul asks, then a new package goes in", async () => {
    await complete();
    const first = await prepare();
    const rejected = await reject();
    await setGateClock(db, PAST_UNDO());
    const before = await prepare();
    expect(await requeue()).toEqual({ ok: true, value: { replayed: false } });
    const second = await prepare();
    const pending = await listPendingApprovals(db, candidateId);
    expect([
      before,
      second.kind === "filed" && first.kind === "filed" && second.packageId !== first.packageId,
      second.kind === "filed" && second.requestId !== rejected,
      pending.map((p) => p.requestId),
      await status(),
    ]).toEqual([
      { kind: "refused", reason: "not_queued" },
      true,
      true,
      [second.kind === "filed" ? second.requestId : "none"],
      "awaiting_approval",
    ]);
  });

  it("moves the application back to queued as Paul's, with a reason the feed words", async () => {
    await complete();
    await prepare();
    await reject();
    await setGateClock(db, PAST_UNDO());
    await requeue();
    expect([await status(), await queuedMoves()]).toEqual(["queued", [["user", "prepare_again"]]]);
  });

  it("asking twice moves it once, under one key per turned-down request", async () => {
    await complete();
    await prepare();
    const rejected = await reject();
    await setGateClock(db, PAST_UNDO());
    const results = [await requeue(), await requeue()];
    const keys = (await readEventsAfter(db, candidateId, 0n, 500))
      .filter((e) => e.event.type === "application.queued")
      .map((e) => e.event.idempotencyKey);
    expect([results, keys]).toEqual([
      [
        { ok: true, value: { replayed: false } },
        { ok: true, value: { replayed: true } },
      ],
      [requeueKey(applicationId, rejected)],
    ]);
  });

  it("refuses while the package still waits for Paul, and while the rejection can still be undone", async () => {
    await complete();
    await prepare();
    const waiting = await requeue();
    await reject();
    const undoable = await requeue();
    expect([waiting, undoable, await status()]).toEqual([
      { ok: false, error: { kind: "NotTurnedDown" } },
      { ok: false, error: { kind: "NotTurnedDown" } },
      "awaiting_approval",
    ]);
  });

  it("doesn't say it was sent back when a repeat comes after the application moved on", async () => {
    await complete();
    await prepare();
    await reject();
    await setGateClock(db, PAST_UNDO());
    await requeue();
    await transitionApplication(db, {
      candidateId,
      applicationId: ApplicationId.parse(applicationId),
      from: "queued",
      to: "withdrawn",
      actor: "user",
      reason: "",
      inputsSummary: "",
      links: [],
      idempotencyKey: `application:${applicationId}:test:withdrawn`,
    });
    expect(await requeue()).toEqual({ ok: false, error: { kind: "NotTurnedDown" } });
  });

  it("refuses an application that isn't the candidate's or doesn't exist", async () => {
    const [other] = await db.insert(schema.candidate).values({ displayName: "Other" }).returning();
    const otherId = CandidateId.parse(other?.id ?? "");
    expect([
      await requeueTurnedDown(db, otherId, applicationId),
      await requeueTurnedDown(db, candidateId, "not-a-uuid"),
    ]).toEqual([
      { ok: false, error: { kind: "NotFound" } },
      { ok: false, error: { kind: "NotFound" } },
    ]);
  });

  it("says it can be prepared again only once the rejection took effect", async () => {
    await complete();
    await prepare();
    const waiting = await canPrepareAgain(db, candidateId, applicationId);
    await reject();
    const undoable = await canPrepareAgain(db, candidateId, applicationId);
    await setGateClock(db, PAST_UNDO());
    const ready = await canPrepareAgain(db, candidateId, applicationId);
    await requeue();
    const moved = await canPrepareAgain(db, candidateId, applicationId);
    expect([waiting, undoable, ready, moved]).toEqual([false, false, true, false]);
  });
});

describe("a job Paul applies to himself (NS-393)", () => {
  const byHand = (url: string) =>
    db.insert(schema.jobSource).values({
      candidateId,
      jobId,
      url,
      method: "jsonld",
      ats: null,
      atsPostingId: null,
    });
  const GOOGLE = "https://www.google.com/about/careers/applications/jobs/results/1-engineer/";

  it("stops for Paul with apply_by_hand once his contact and the job's resume are stored", async () => {
    await byHand(GOOGLE);
    await setContact(db, { candidateId, contact: CONTACT });
    await tailor();
    expect(await prepare()).toEqual({
      kind: "needs_human",
      reasons: { apply_by_hand: 1 },
      recorded: true,
    });
    expect(await status()).toBe("queued");
    expect(await listPendingApprovals(db, candidateId)).toEqual([]);
  });

  it("asks for the contact and the resume first, never apply_by_hand without them", async () => {
    await byHand("https://apply.deloitte.com/careers/JobDetail/x/1");
    expect(await prepare()).toEqual({
      kind: "needs_human",
      reasons: { no_contact: 1, no_resume_file: 1 },
      recorded: true,
    });
  });

  it("never hands the job to the general filler, even beside an ordinary careers page", async () => {
    await byHand("https://careers.example.com/jobs/7");
    await byHand(GOOGLE);
    await setContact(db, { candidateId, contact: CONTACT });
    await tailor();
    expect((await prepare()).kind).toBe("needs_human");
  });

  it("records the stop once when prepared twice", async () => {
    await byHand(GOOGLE);
    await setContact(db, { candidateId, contact: CONTACT });
    await tailor();
    await prepare();
    expect(await prepare()).toEqual({
      kind: "needs_human",
      reasons: { apply_by_hand: 1 },
      recorded: false,
    });
    expect(await needsYou()).toHaveLength(1);
  });
});

describe("an unmatched question answered for this application only (NS-374 item 10)", () => {
  const ASKED = "What would you change about our onboarding flow?";
  const FIELD: JobFormQuestion = {
    fieldName: "question_88",
    label: ASKED,
    required: true,
    kind: "textarea",
    choices: null,
    group: 5,
  };

  it("stops for Paul, offering the question in the employer's words for drafting", async () => {
    await complete([...STANDARD, SPONSORSHIP, FIELD]);
    let offered: DraftableQuestion[] = [];
    const result = await preparePackage(db, { candidateId, applicationId }, (questions) => {
      offered = questions;
    });
    expect([result.kind, offered.map((q) => [q.fieldName, q.question, q.thisApplication])]).toEqual(
      ["needs_human", [["question_88", ASKED, true]]],
    );
  });

  const OWN_ID = "00000000-0000-4000-8000-00000000ab01";
  const OWN_TEXT = "I would add a checklist for the first week.";

  // Paul's answer to the field's own question, approved and past its undo window.
  async function approveOwnAnswer(): Promise<void> {
    const filed = await fileAnswerDraft(db, {
      candidateId,
      answerId: OWN_ID,
      applicationId,
      fieldName: "question_88",
      canonicalId: fieldAnswerId("question_88", ASKED),
      kind: "this_application",
      question: ASKED,
      shortText: OWN_TEXT,
      longText: null,
      confidence: 0,
      storyIds: [],
      atomIds: [],
    });
    if (!filed.ok) throw new Error(filed.error.kind);
    const decided = await decideApprovals(db, {
      candidateId,
      requestIds: [filed.value.requestId],
      decision: "approve",
    });
    if (!decided.ok) throw new Error(decided.error.kind);
    await setGateClock(db, new Date(Date.now() + 10 * 60_000));
  }

  it("files the package with the answer Paul approved for this application", async () => {
    await complete([...STANDARD, SPONSORSHIP, FIELD]);
    await approveOwnAnswer();
    const result = await prepare();
    const [pkg] = await storedPackages();
    expect([result.kind, pkg?.fields.question_88]).toEqual(["filed", OWN_TEXT]);
  });

  // The filed package's shape, under a new round's id, sent to the Gate with the given own answers.
  // `before` runs after the first filing, so a test can change what storage holds.
  async function fileAgain(
    fields: Record<string, unknown>,
    own: { fieldName: string; answerId: string }[],
    before: () => Promise<void> = async () => {},
  ) {
    await complete([...STANDARD, SPONSORSHIP, FIELD]);
    await approveOwnAnswer();
    await prepare();
    const [pkg] = await storedPackages();
    if (pkg === undefined) throw new Error("expected a filed package");
    await before();
    return requestPackageApproval(db, {
      candidateId,
      package: { ...pkg, packageId: randomUUID(), fields: { ...pkg.fields, ...fields } },
      claims: [],
      ownAnswers: own,
      actor: "system",
      idempotencyKey: randomUUID(),
    });
  }
  const refused = { ok: false, error: { kind: "InvalidRequest", fields: ["ownAnswers"] } };

  it("refuses a package naming an own answer whose text isn't the one Paul approved", async () => {
    const result = await fileAgain({ question_88: "I would rebuild it." }, [
      { fieldName: "question_88", answerId: OWN_ID },
    ]);
    expect(result).toEqual(refused);
  });

  it("refuses an own answer named with another answer's id", async () => {
    const result = await fileAgain({}, [
      { fieldName: "question_88", answerId: "00000000-0000-4000-8000-00000000ab02" },
    ]);
    expect(result).toEqual(refused);
  });

  it("refuses an own answer named on another field than its own", async () => {
    const result = await fileAgain({ question_1: OWN_TEXT }, [
      { fieldName: "question_1", answerId: OWN_ID },
    ]);
    expect(result).toEqual(refused);
  });

  it("refuses an own answer once the form asks its field in other words", async () => {
    const result = await fileAgain({}, [{ fieldName: "question_88", answerId: OWN_ID }], () =>
      saveJobForm(db, {
        candidateId,
        jobId,
        ats: "greenhouse",
        questions: [...STANDARD, SPONSORSHIP, { ...FIELD, label: `${ASKED} Be brief.` }],
      }).then(() => undefined),
    );
    expect(result).toEqual(refused);
  });

  it("names each field it filled from an own answer to the Gate when it files", async () => {
    await complete([...STANDARD, SPONSORSHIP, FIELD]);
    await approveOwnAnswer();
    await prepare();
    const [pkg] = await storedPackages();
    if (pkg === undefined) throw new Error("expected a filed package");
    // A producer that names the own answer on another field: filePackage must pass it on, so
    // the Gate refuses the package.
    const assembled = {
      package: { ...pkg, packageId: randomUUID(), fields: { ...pkg.fields, question_1: OWN_TEXT } },
      sources: [{ fieldName: "question_1", from: "this_application", answerId: OWN_ID }],
    } as unknown as Assembled;
    expect([ownAnswers(assembled), await filePackage(db, candidateId, assembled)]).toEqual([
      [{ fieldName: "question_1", answerId: OWN_ID }],
      refused,
    ]);
  });

  it("files an own answer the Gate finds in storage", async () => {
    const result = await fileAgain({}, [{ fieldName: "question_88", answerId: OWN_ID }]);
    expect(result.ok).toBe(true);
  });
});

describe("the question-confirm step (NS-374 item 10)", () => {
  // Code leaves this label new; why-this-company is one of the confirm step's candidates for it.
  const CLOSE = "What drew you to us?";
  const CLOSE_FIELD: JobFormQuestion = {
    fieldName: "question_77",
    label: CLOSE,
    required: true,
    kind: "textarea",
    choices: null,
    group: 4,
  };
  const whyCompany = matchQuestion("Why do you want to join Example Co?");
  if (whyCompany.status !== "matched") throw new Error("fixture must match");
  const PICK: ConfirmedMatch = { match: { ...whyCompany, confirmedBy: "model" }, by: "model" };

  // Paul's banked answer to why-this-company, approved and past its undo window.
  async function bankWhyCompany(): Promise<void> {
    const answerId = randomUUID();
    const content = {
      canonicalId: "why-this-company",
      shortText: "I like what {company} builds.",
      longText: null,
    };
    const requested = await requestApproval(db, {
      candidateId,
      kind: "answer",
      subject: `answer:${answerId}`,
      contentSha256: answerContentSha256({ ...content, kind: "company_specific", applicationId }),
      facts: null,
      actor: "agent:answers",
      idempotencyKey: randomUUID(),
    });
    if (!requested.ok) throw new Error(requested.error.kind);
    const decided = await decideApprovals(db, {
      candidateId,
      requestIds: [requested.value.requestId],
      decision: "approve",
    });
    const result = decided.ok ? decided.value[0]?.result : undefined;
    if (!result?.ok) throw new Error("not approved");
    await setGateClock(db, new Date(Date.now() + UNDO_WINDOW_MS + 60_000));
    const saved = await saveApprovedAnswer(db, {
      candidateId,
      answerId,
      decisionId: result.value.decisionId,
      applicationId,
      kind: "company_specific",
      edited: false,
      confidence: 0.9,
      storyIds: [],
      atomIds: [],
      traceId: null,
      ...content,
    });
    if (!saved.ok) throw new Error(saved.error.kind);
  }

  const askedOf = (answer: () => Promise<ConfirmedMatch>) => {
    const asked: string[] = [];
    return {
      asked,
      confirm: async (label: string) => {
        asked.push(label);
        return answer();
      },
    };
  };

  it("files the banked answer for a question code left new, once the model picks it", async () => {
    await complete([...STANDARD, SPONSORSHIP, CLOSE_FIELD]);
    await bankWhyCompany();
    const port = askedOf(async () => PICK);
    const result = await preparePackage(db, { candidateId, applicationId }, undefined, {
      confirm: port.confirm,
    });
    const [pkg] = await storedPackages();
    expect([port.asked, result.kind, pkg?.fields.question_77]).toEqual([
      [CLOSE],
      "filed",
      "I like what Example Corp builds.",
    ]);
  });

  it("files the model's pick as a new answer, so the Gate never counts it as reuse", async () => {
    await complete([...STANDARD, SPONSORSHIP, CLOSE_FIELD]);
    await bankWhyCompany();
    const port = askedOf(async () => PICK);
    await preparePackage(db, { candidateId, applicationId }, undefined, { confirm: port.confirm });
    const requests = await db
      .select({
        kind: approvalSchema.approvalRequest.kind,
        facts: approvalSchema.approvalRequest.facts,
      })
      .from(approvalSchema.approvalRequest);
    const pkg = requests.find((r) => r.kind === "application_package");
    // The sponsorship answer comes from a setting and the confirmed one from the model's pick:
    // both are new, so no rule can approve this package.
    expect(pkg?.facts?.answers.map((a) => a.source)).toEqual(["new", "new"]);
  });

  it("still stops for Paul when the confirm call throws, and the step doesn't fail", async () => {
    await complete([...STANDARD, SPONSORSHIP, CLOSE_FIELD]);
    await bankWhyCompany();
    const port = askedOf(async () => {
      throw new Error("held back");
    });
    const result = await preparePackage(db, { candidateId, applicationId }, undefined, {
      confirm: port.confirm,
    });
    expect([port.asked, result]).toEqual([
      [CLOSE],
      { kind: "needs_human", reasons: { not_matched: 1 }, recorded: true },
    ]);
  });

  it("makes no call when something else already stops the package", async () => {
    const phone: JobFormQuestion = {
      fieldName: "phone",
      label: "Phone",
      required: true,
      kind: "text",
      choices: null,
      group: 3,
    };
    await complete([...STANDARD, SPONSORSHIP, CLOSE_FIELD, phone]);
    await bankWhyCompany();
    const port = askedOf(async () => PICK);
    const result = await preparePackage(db, { candidateId, applicationId }, undefined, {
      confirm: port.confirm,
    });
    expect([port.asked, result.kind]).toEqual([[], "needs_human"]);
  });

  it("makes no call while the package can't be built", async () => {
    await bankWhyCompany();
    const port = askedOf(async () => PICK);
    await preparePackage(db, { candidateId, applicationId }, undefined, { confirm: port.confirm });
    expect(port.asked).toEqual([]);
  });
});

it("does not file an application when a separate disclosure needs the applicant", async () => {
  await complete(STANDARD.map((q) => ({ ...q, disclosureReview: true })));
  expect(
    await draftableForApplication(db, { candidateId, applicationId }, { manual: true }),
  ).toEqual([]);
  expect(await prepare()).toMatchObject({
    kind: "needs_human",
    reasons: { required_disclosure: 1 },
  });
  expect(await listPendingApprovals(db, candidateId)).toHaveLength(0);
});
