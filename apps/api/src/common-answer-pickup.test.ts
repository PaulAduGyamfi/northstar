import {
  applicationPackageSchema,
  type Db,
  type JobFormQuestion,
  listPendingApprovals,
  readApplicationProgress,
  readBankAnswer,
  readPipelineState,
  readPipelineWork,
  readProfileSettings,
  reviewApplicationAnswer,
  saveJobForm,
  saveTailoredResume,
  schema,
  setAddress,
  setContact,
  setEligibility,
  setProfileSetting,
  writeProfileImport,
} from "@northstar/db";
import { createReusableTestDb, setGateClock } from "@northstar/db/testing";
import { CandidateId, fieldAnswerId, UNDO_WINDOW_MS } from "@northstar/domain";
import { prepareApplication, preparePackage } from "@northstar/pipeline";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { commonAnswerPorts } from "./common-answers.js";

// ANS-005, APPLY-001. Exercise the stored form, stop, API save and actual package
// preparation. Only the worker wake is local to the test. No job site is opened.
let db: Db;
let reset: () => Promise<void>;
let close: () => Promise<void>;
let candidateId: CandidateId;
let profileSourceId: string;
let posting: number;

beforeAll(async () => {
  ({ db, reset, close } = await createReusableTestDb());
});
afterAll(() => close());

beforeEach(async () => {
  await reset();
  posting = 4012000;
  const [person] = await db
    .insert(schema.candidate)
    .values({ displayName: "Test Person" })
    .returning();
  candidateId = CandidateId.parse(person?.id);
  await setContact(db, {
    candidateId,
    contact: { firstName: "Test", lastName: "Person", email: "test@example.com", phone: null },
  });
  const profile = await writeProfileImport(db, {
    candidateId,
    fileName: "resume.txt",
    textSha256: "e".repeat(64),
    promptVersion: 1,
    model: "claude-opus-5-5",
    traceId: null,
    call: {},
    extract: { roles: [], education: [], atoms: [], skills: [], certifications: [], links: [] },
  });
  profileSourceId = profile.sourceId;
});

const linkedin = "What is your LinkedIn profile URL?";
const url = "https://example.com/in/test";
const location = "Current location";
const bio = "Tell us about yourself.";
const relocation = "Are you willing to relocate?";
const authorization = "Are you legally work authorized to work in the US?";
const workRights = "Are you legally authorized to work in the United States?";
const sponsorNow = "Do you require visa sponsorship in the US?";
const sponsor =
  "Will you now (or in the future) require visa sponsorship in order to work in the US?";
const canadaSponsor = sponsor.replace("the US", "Canada");
const dropdowns = new Set([
  relocation,
  authorization,
  workRights,
  sponsorNow,
  sponsor,
  canadaSponsor,
]);

function questions(labels: string[]): JobFormQuestion[] {
  return labels.map((label, group) => ({
    fieldName: `question_${group}`,
    label,
    required: true,
    group,
    kind: dropdowns.has(label) ? "select" : "text",
    choices: dropdowns.has(label)
      ? [
          { label: "Yes", value: "1" },
          { label: "No", value: "0" },
        ]
      : null,
  }));
}

const prepare = (applicationId: string) => preparePackage(db, { candidateId, applicationId });

async function application(
  labels: string[],
  status: "queued" | "needs_human" | "submitted" = "queued",
  oracle = false,
) {
  const id = String(posting++);
  const [company] = await db
    .insert(schema.company)
    .values({ candidateId, name: `Example ${id}` })
    .returning();
  if (!company) throw new Error("missing test company");
  const url = oracle
    ? `https://acme.fa.us2.oraclecloud.com/hcmUI/CandidateExperience/en/sites/CX_1/job/${id}`
    : `https://boards.greenhouse.io/example/jobs/${id}`;
  const [job] = await db
    .insert(schema.job)
    .values({
      candidateId,
      companyId: company.id,
      title: "Engineer",
      url,
      ats: oracle ? null : "greenhouse",
    })
    .returning();
  if (!job) throw new Error("missing test job");
  const jobId = job.id;
  const [app] = await db
    .insert(schema.application)
    .values({ candidateId, jobId, status })
    .returning();
  if (!app) throw new Error("missing test application");
  await db.insert(schema.jobSource).values({
    candidateId,
    jobId,
    url,
    method: oracle ? "jsonld" : "ats_api",
    ats: oracle ? null : "greenhouse",
    atsPostingId: oracle ? null : id,
  });
  if (!oracle)
    await saveJobForm(db, { candidateId, jobId, ats: "greenhouse", questions: questions(labels) });
  await saveTailoredResume(db, {
    candidateId,
    jobId,
    profileSourceId,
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
  if (!oracle && status === "queued") expect((await prepare(app.id)).kind).toBe("needs_human");
  return { jobId, applicationId: app.id };
}

function harness(start = true) {
  const woke: string[] = [];
  const ports = commonAnswerPorts(
    db,
    async () => candidateId,
    async (id) => {
      woke.push(id);
      return start;
    },
  );
  return { ...ports, woke };
}

// Each case prepares several applications twice against the full migrated database.
describe("questions in common pickup", { timeout: 30_000 }, () => {
  it("resumes an Oracle job waiting only for a postal address, including after an unavailable wake", async () => {
    const { applicationId } = await application([], "queued", true);
    const input = { candidateId, applicationId };
    expect(await prepareApplication(db, input)).toMatchObject({
      kind: "needs_human",
      reasons: { no_address: 1 },
    });
    const ports = harness(false);
    expect((await readPipelineWork(db, candidateId)).toPrepare[0]?.resumeKey).toBeUndefined();
    expect(
      await setAddress(db, {
        candidateId,
        address: {
          country: "United States",
          addressLine1: "1 Example Street",
          addressLine2: null,
          city: "Springfield",
          region: "NY",
          postalCode: "10001",
          county: null,
        },
      }),
    ).toMatchObject({ ok: true, value: { saved: true } });
    expect(await ports.afterSave({ kind: "address" })).toEqual({ matched: 1, started: 0 });
    expect(ports.woke).toEqual([applicationId]);
    expect((await readPipelineWork(db, candidateId)).toPrepare[0]?.resumeKey).toMatch(/^\d+$/);
    expect((await prepareApplication(db, input)).kind).toBe("filed");
  });

  it("wakes both waiting jobs and only files the one with no further gaps for approval", async () => {
    const ready = await application([linkedin]);
    const partial = await application([bio, linkedin]);
    const handoff = await application([linkedin], "needs_human");
    const sent = await application([linkedin], "submitted");
    const ports = harness();
    const group = (await ports.list()).find((item) => item.question === linkedin);
    if (!group) throw new Error("expected a shared LinkedIn question");
    const ids = [ready.applicationId, partial.applicationId].sort();
    expect(group.jobs.map((job) => job.applicationId).sort()).toEqual(ids);
    const reuse = await ports.reuse(ready.applicationId);
    expect(reuse.get(fieldAnswerId("question_0", linkedin))).toMatchObject({
      id: group.id,
      count: 2,
    });
    expect(await ports.save(group.id, url)).toEqual({
      saved: true,
      matched: 2,
      started: 2,
      stillWaiting: 1,
    });
    expect(ports.woke.sort()).toEqual(ids);
    expect(await prepare(ready.applicationId)).toMatchObject({ kind: "filed", decision: null });
    expect(await prepare(partial.applicationId)).toMatchObject({
      kind: "needs_human",
      reasons: { no_bank_answer: 1 },
    });
    expect(await listPendingApprovals(db, candidateId, "application_package")).toHaveLength(1);
    const progress = await readApplicationProgress(db, candidateId, ids);
    expect(progress.get(ready.applicationId)?.needs).toBeNull();
    expect(progress.get(partial.applicationId)?.needs).toEqual({ no_bank_answer: 1 });
    expect((await readPipelineState(db, candidateId, handoff.applicationId))?.status).toBe(
      "needs_human",
    );
    expect((await readPipelineState(db, candidateId, sent.applicationId))?.status).toBe(
      "submitted",
    );
    expect(await ports.save(group.id, url)).toBe("changed");
    expect(ports.woke).toEqual(ids);
  });

  it("lets the normal starter pick up a reusable answer once when immediate wake is unavailable", async () => {
    const a = await application([bio]);
    const b = await application([bio]);
    const ports = harness(false);
    const [group] = await ports.list();
    if (!group) throw new Error("expected a shared narrative");
    const answer = "I build accessible software.";
    expect(await ports.save(group.id, answer)).toEqual({
      saved: true,
      matched: 2,
      started: 0,
      stillWaiting: 0,
    });
    expect(await readBankAnswer(db, candidateId, "about-yourself")).toMatchObject({
      shortText: answer,
      version: 1,
    });
    const { toPrepare } = await readPipelineWork(db, candidateId);
    expect(toPrepare.map((item) => item.applicationId).sort()).toEqual(
      [a.applicationId, b.applicationId].sort(),
    );
    for (const item of toPrepare) {
      expect(item.resumeKey).toMatch(/^\d+$/);
      expect((await prepare(item.applicationId)).kind).toBe("filed");
    }
    expect((await readPipelineWork(db, candidateId)).toPrepare).toEqual([]);
    expect(await listPendingApprovals(db, candidateId, "application_package")).toHaveLength(2);
  });

  it("refuses a stale group when just one employer changed the options", async () => {
    await application([relocation]);
    const b = await application([relocation]);
    const ports = harness();
    const [group] = await ports.list();
    if (!group) throw new Error("expected a shared relocation question");
    const changed = questions([relocation]);
    changed[0]?.choices?.reverse();
    await saveJobForm(db, { candidateId, jobId: b.jobId, ats: "greenhouse", questions: changed });
    expect(await ports.save(group.id, "Yes")).toBe("changed");
    expect(await readProfileSettings(db, candidateId)).toEqual([]);
    expect(ports.woke).toEqual([]);
  });

  it("keeps a job-specific answer ahead of the new profile default", async () => {
    const question = "Portfolio URL";
    const fieldName = "question_0";
    const special = await application([question]);
    const other = await application([question]);
    const now = new Date("2026-12-12T12:00:00Z");
    await setGateClock(db, now);
    const text = "https://example.com/design";
    expect(
      await reviewApplicationAnswer(db, {
        applicationId: special.applicationId,
        candidateId,
        question,
        fieldName,
        kind: "this_application",
        confidence: 1,
        text,
        canonicalId: fieldAnswerId(fieldName, question),
      }),
    ).toBe(true);
    await setGateClock(db, new Date(now.getTime() + UNDO_WINDOW_MS + 1));
    const ports = harness();
    const [group] = await ports.list();
    if (!group) throw new Error("expected the portfolio question");
    expect(group.jobs.map((j) => j.applicationId)).toEqual([other.applicationId]);
    expect(await ports.save(group.id, "http://example.com/work")).toBe("invalid");
    expect(ports.woke).toEqual([]);
    expect(await readProfileSettings(db, candidateId)).toEqual([]);
    const shared = "https://example.com/work";
    expect(await ports.save(group.id, shared)).toEqual({
      saved: true,
      matched: 1,
      started: 1,
      stillWaiting: 0,
    });
    expect(ports.woke).toEqual([other.applicationId]);
    for (const app of [special, other])
      expect((await prepare(app.applicationId)).kind).toBe("filed");
    const rows = await db.select().from(applicationPackageSchema.applicationPackage);
    expect(
      Object.fromEntries(rows.map((row) => [row.applicationId, row.package.fields[fieldName]])),
    ).toEqual({
      [special.applicationId]: text,
      [other.applicationId]: shared,
    });
  });

  it("wakes the matching jobs when the person saves a setting from setup", async () => {
    const a = await application([location]);
    const b = await application([location]);
    await application([linkedin]);
    const ports = harness();
    const field = "current_location";
    await setProfileSetting(db, { candidateId, field, value: "Example City" });
    expect(await ports.afterSave({ kind: "setting", field })).toEqual({ matched: 2, started: 2 });
    expect(ports.woke.sort()).toEqual([a.applicationId, b.applicationId].sort());
    for (const id of ports.woke) expect((await prepare(id)).kind).toBe("filed");
  });

  it("offers plain country questions together without treating one period as both", async () => {
    await application([workRights, sponsorNow, sponsor]);
    await application([workRights, sponsorNow, sponsor]);
    const ports = harness();
    const groups = await ports.list();
    expect(groups.map((group) => group.question).sort()).toEqual([workRights, sponsorNow].sort());
    const current = groups.find((group) => group.question === sponsorNow);
    if (!current) throw new Error("expected a current sponsorship question");
    expect(current.jobs).toHaveLength(2);
    expect(await ports.save(current.id, "No")).toEqual({
      saved: true,
      matched: 2,
      started: 2,
      stillWaiting: 2,
    });
    expect(await readProfileSettings(db, candidateId)).toEqual([
      {
        field: "needs_sponsorship_now",
        qualifier: expect.stringMatching(/^united states$/i),
        value: "no",
      },
    ]);
    expect((await ports.list()).map((group) => group.question)).toEqual([workRights]);
    for (const id of ports.woke) {
      const pending = await prepare(id);
      expect(pending.kind).toBe("needs_human");
      if (pending.kind === "needs_human")
        expect(Object.values(pending.reasons).reduce((n, v) => n + v, 0)).toBe(2);
    }
  });

  it("applies both sponsorship periods for the right country without extending them to other countries", async () => {
    const us = await application([authorization, sponsor]);
    const canada = await application([canadaSponsor]);
    const ports = harness();
    const qualifier = "United States";
    expect(
      await setEligibility(db, candidateId, qualifier, {
        work_authorization: "yes",
        needs_sponsorship_now: "no",
        needs_sponsorship_future: "yes",
      }),
    ).toBe(true);
    expect(await ports.afterSave({ kind: "eligibility", qualifier })).toEqual({
      matched: 1,
      started: 1,
    });
    expect(ports.woke).toEqual([us.applicationId]);
    expect((await prepare(us.applicationId)).kind).toBe("filed");
    expect((await prepare(canada.applicationId)).kind).toBe("needs_human");
    const [filed] = await db.select().from(applicationPackageSchema.applicationPackage);
    expect(filed?.package.fields).toEqual({ question_0: "Yes", question_1: "Yes" });
  });
});
