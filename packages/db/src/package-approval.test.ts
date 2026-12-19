import { randomUUID } from "node:crypto";
import {
  askedAs,
  CandidateId,
  fieldAnswerId,
  greenhouseSelectionId,
  type PackageFacts,
  PROFILE_SEND_SWITCH,
  packageSha256,
  packageSubject,
  parsePackage,
  UNDO_WINDOW_MS,
} from "@northstar/domain";
import { eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { bankApprovedAnswer, fileAnswerDraft } from "./answer-draft-write.js";
import { setAnswerLock } from "./answer-locks.js";
import { answerContentSha256, saveApprovedAnswer, saveProfileAnswer } from "./answer-write.js";
import { saveApplicationAnswer } from "./application-answer-write.js";
import {
  readDecisionPackage,
  readHandoffFill,
  readHandoffPackage,
} from "./application-package-read.js";
import { applicationPackage } from "./application-package-schema.js";
import { applySubmission, applySubmissionPress } from "./apply-schema.js";
import { approvalRequest } from "./approval-schema.js";
import { decideApprovals, requestApproval, setApprovalPolicies } from "./approval-write.js";
import { setContact } from "./contact-write.js";
import { saveDraftedCoverLetter } from "./cover-letter-draft-write.js";
import { removeCoverLetter, setCoverLetter } from "./cover-letter-write.js";
import type { Db } from "./db.js";
import { searchPreference } from "./fit-schema.js";
import { PREFERENCE_DEFAULTS, saveFitScore, savePreferences } from "./fit-write.js";
import { applyHandoff, applyHandoffDone } from "./handoff-schema.js";
import { type JobFormQuestion, jobForm } from "./job-form-schema.js";
import { saveJobForm } from "./job-form-write.js";
import { setKillSwitch } from "./kill-switch-write.js";
import { assignTag } from "./mail-link-write.js";
import { type BankClaim, derivePackage, requestPackageApproval } from "./package-approval.js";
import { readPackageInputs } from "./package-read.js";
import { experienceAtom, profileSource } from "./profile-schema.js";
import { writeProfileImport } from "./profile-write.js";
import { ruleAnswerReview, ruleBankedAnswerPackages } from "./rule-answer-read.js";
import { application, company, job, jobSource } from "./schema.js";
import { saveTailoredResume } from "./tailor-write.js";
import { admitProfileSites, createReusableTestDb, seedApplication } from "./test/pglite.js";

// The Gate derives an application package's policy facts itself (NS-213 slice 1). Synthetic data
// only; the seeded company is "Example Corp".

const NOW = new Date("2026-11-25T12:00:00Z");

let db: Db;
let close: () => Promise<void>;
let candidateId: CandidateId;
let applicationId: string;
let jobId: string;
let companyId: string;

// One database for the file, emptied before each test (NS-368): starting a fresh one per test
// passed the 10 s hook limit on a busy CI runner.
let reset: () => Promise<void>;
beforeAll(async () => {
  ({ db, reset, close } = await createReusableTestDb());
});
afterAll(() => close());

beforeEach(async () => {
  await reset();
});

async function seedJob(status: "queued" | "awaiting_approval"): Promise<void> {
  const seeded = await seedApplication(db, status);
  candidateId = CandidateId.parse(seeded.candidateId);
  applicationId = seeded.applicationId;
  jobId = seeded.jobId;
  companyId = seeded.companyId;
  await setClock(NOW);
  await storeJobInputs();
}

let clock = NOW;
async function setClock(at: Date): Promise<void> {
  clock = at;
  await db.execute(sql`select set_config('northstar.gate_test_now', ${at.toISOString()}, false)`);
}

// A textarea and a choice, as the Greenhouse reader stores them.
const FORM: JobFormQuestion[] = [
  {
    fieldName: "question_1",
    label: "Why us?",
    required: true,
    kind: "textarea",
    choices: null,
    group: 0,
  },
  {
    fieldName: "question_2",
    label: "Are you willing to relocate?",
    required: true,
    kind: "select",
    choices: [
      { label: "Yes", value: "1" },
      { label: "No", value: "0" },
    ],
    group: 1,
  },
];

const CONTACT = { firstName: "Test", lastName: "Person", email: "test@example.com", phone: null };
let resumeSha = "";
let letterSha = "";
let sourceId = "";

// Most tests use the standard board. Corporate links have their own source fixture.
const storeBoardSource = () => seedBoardJob("awaiting_approval");
async function seedBoardJob(status: "queued" | "awaiting_approval"): Promise<void> {
  await seedJob(status);
  await db.insert(jobSource).values({
    candidateId,
    jobId,
    url: "https://boards.greenhouse.io/example/jobs/4012345",
    method: "ats_api",
    ats: "greenhouse",
    atsPostingId: "4012345",
  });
}

async function storeJobInputs(): Promise<void> {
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
  sourceId = source?.id ?? "";
  await saveTailoredResume(db, {
    candidateId,
    jobId,
    profileSourceId: sourceId,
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
  resumeSha = (await readPackageInputs(db, candidateId, applicationId))?.resume?.pdfSha256 ?? "";
  // Paul's own cover letter (NS-390 slice 2a): the only one a package may send.
  letterSha = (
    await setCoverLetter(db, { candidateId, bytes: new TextEncoder().encode("%PDF-1.7 letter") })
  ).sha256;
}

const pkg = (fields: Record<string, string | string[]>, coverLetter = false) => ({
  packageId: randomUUID(),
  applicationId,
  ats: "greenhouse",
  postingId: "4012345",
  applyUrl: "https://boards.greenhouse.io/example/jobs/4012345",
  contact: CONTACT,
  resume: { fileName: "Test-Person-resume.pdf", sha256: resumeSha },
  coverLetter: coverLetter ? { fileName: "cover.pdf", sha256: letterSha } : null,
  fields,
});

const request = (p: unknown, claims: BankClaim[] = []) =>
  requestPackageApproval(db, {
    candidateId,
    package: p,
    claims,
    actor: "system",
    idempotencyKey: randomUUID(),
  });

// The facts stored with the request: what Paul's policies were run on.
async function storedFacts(p: unknown, claims: BankClaim[] = []): Promise<PackageFacts | null> {
  const filed = await request(p, claims);
  if (!filed.ok) throw new Error(filed.error.kind);
  const [row] = await db
    .select({ facts: approvalRequest.facts })
    .from(approvalRequest)
    .where(eq(approvalRequest.id, filed.value.requestId));
  return row?.facts ?? null;
}

// An approved Gate decision for an answer, as the answer bank gets one.
async function approvedDecision(answerId: string, content: AnswerDraft): Promise<string> {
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
  return result.value.decisionId;
}
type AnswerDraft = { canonicalId: string; shortText: string; longText: string | null };

// One banked answer (version 1), approved through the Gate as the answer bank does.
async function bankAnswer(shortText: string, longText: string | null = null): Promise<string> {
  const answerId = randomUUID();
  const content: AnswerDraft = { canonicalId: "why-this-company", shortText, longText };
  const decisionId = await approvedDecision(answerId, content);
  await setClock(new Date(clock.getTime() + UNDO_WINDOW_MS + 60_000));
  const saved = await saveApprovedAnswer(db, {
    candidateId,
    answerId,
    decisionId,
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
  return answerId;
}

const claim = (fieldName: string, answerId: string, over: Partial<BankClaim> = {}): BankClaim => ({
  fieldName,
  answerId,
  version: 1,
  variant: "short",
  source: "bank_exact",
  ...over,
});

async function scoreJob(score: number): Promise<void> {
  await savePreferences(db, { candidateId, values: PREFERENCE_DEFAULTS, now: NOW });
  const [pref] = await db.select({ id: searchPreference.id }).from(searchPreference);
  await saveFitScore(db, {
    candidateId,
    now: NOW,
    jobId,
    preferenceId: pref?.id ?? "",
    preferenceVersion: 1,
    profileSourceId: sourceId,
    jobFingerprint: "f".repeat(64),
    score,
    band: "queue",
    reason: "ok",
    stretch: false,
    components: {},
    evidence: {},
  });
}

// This job's form shape went out through the Apply Gateway on another job (APPLY-003).
async function formSentBefore(): Promise<void> {
  const sha256 = (await readPackageInputs(db, candidateId, applicationId))?.form?.sha256 ?? "";
  const [other] = await db
    .insert(job)
    .values({
      candidateId,
      companyId,
      title: "Other role",
      url: "https://jobs.example.com/o",
      status: "ready",
    })
    .returning({ id: job.id });
  const [app] = await db
    .insert(application)
    .values({ candidateId, jobId: other?.id ?? "", status: "submitted" })
    .returning({ id: application.id });
  await db.insert(jobForm).values({
    candidateId,
    jobId: other?.id ?? "",
    ats: "greenhouse",
    sha256,
    questions: FORM,
    readAt: new Date(NOW.getTime() - 3_600_000),
  });
  const decisionId = await approvedDecision(randomUUID(), {
    canonicalId: "why-this-role",
    shortText: "A synthetic answer.",
    longText: null,
  });
  await db.insert(applySubmission).values({
    candidateId,
    applicationId: app?.id ?? "",
    decisionId,
    ats: "greenhouse",
    requisitionKey: `greenhouse:${randomUUID()}`,
    idempotencyKey: `application:${app?.id}:submit`,
    status: "submitted",
    reason: null,
    startedAt: new Date(NOW.getTime() - 60_000),
    finishedAt: NOW,
  });
}

// ADR-0050's switch: pausing the built-in "Your profile only" rule, or turning it back on.
async function pauseProfileRule(on = false): Promise<void> {
  const set = await setKillSwitch(db, {
    candidateId,
    subsystem: PROFILE_SEND_SWITCH,
    enabled: on,
    actor: "user",
    reason: "test",
  });
  if (!set.ok) throw new Error(set.error.kind);
}

describe("branded Greenhouse postings", () => {
  beforeEach(() => seedJob("awaiting_approval"));
  it("refuses a board package when a merged corporate link has conflicting IDs", async () => {
    const target = "https://boards.greenhouse.io/databricks/jobs/4012345";
    await db.insert(jobSource).values([
      {
        candidateId,
        jobId,
        url: target,
        method: "jsonld",
        ats: "greenhouse",
        atsPostingId: "4012345",
      },
      {
        candidateId,
        jobId,
        url: "https://www.databricks.com/company/careers/team/job-4012345?gh_jid=23",
        method: "jsonld",
        ats: null,
        atsPostingId: null,
      },
    ]);
    expect(await request({ ...pkg({}), applyUrl: target })).toEqual({
      ok: false,
      error: { kind: "InvalidRequest", fields: ["package.postingId"] },
    });
  });
  it.each([
    { kind: "legacy", ats: null, atsPostingId: null },
    { kind: "typed", ats: "greenhouse", atsPostingId: "4012345" },
  ] as const)(
    "binds a $kind corporate link to its exact board and posting",
    async ({ ats, atsPostingId }) => {
      await db.insert(jobSource).values({
        candidateId,
        jobId,
        url: "https://databricks.com/company/careers/open-positions/job?gh_jid=4012345",
        method: "jsonld",
        ats,
        atsPostingId,
      });
      const target = "https://boards.greenhouse.io/databricks/jobs/4012345";
      for (const applyUrl of [
        target.replace("databricks", "other"),
        target.replace("4012345", "4012346"),
      ]) {
        expect(await request({ ...pkg({}), applyUrl })).toEqual({
          ok: false,
          error: { kind: "InvalidRequest", fields: ["package.postingId"] },
        });
      }
      expect((await request({ ...pkg({}), applyUrl: target })).ok).toBe(true);
    },
  );
});

describe("confirmed Greenhouse checkbox selections", () => {
  beforeEach(() => seedBoardJob("queued"));
  const fieldName = "question_123[]";
  const question = "Which offices would you consider?";
  const options = ["Denver", "Boston", "Austin"];
  const selected = ["Denver", "Austin"];
  const group: JobFormQuestion = {
    fieldName,
    label: question,
    kind: "multi_select",
    required: true,
    group: 1,
    choices: options.map((label, i) => ({ label, value: String(i) })),
  };
  const form = (...questions: JobFormQuestion[]) =>
    saveJobForm(db, { candidateId, jobId, ats: "greenhouse", questions });
  async function confirm(
    current = group,
    canonicalId = greenhouseSelectionId(current.fieldName, askedAs(current.label), options),
    text = selected.join("\n"),
  ) {
    const saved = await saveApplicationAnswer(db, {
      candidateId,
      applicationId,
      fieldName: current.fieldName,
      canonicalId,
      draftCanonicalId: canonicalId,
      question: askedAs(current.label),
      text,
    });
    if (!saved) throw new Error("could not save selection");
    return (value: string | string[], claims: BankClaim[] = []) =>
      derivePackage(
        db,
        candidateId,
        {
          ...pkg({ [current.fieldName]: value }),
          ...(current.fieldName === fieldName
            ? { selectionIds: { [fieldName]: canonicalId } }
            : {}),
        },
        claims,
        [saved],
      );
  }
  const refused = { ok: false, error: { kind: "InvalidRequest", fields: ["ownAnswers"] } };

  it("recognizes only the saved array in the same order as the form", async () => {
    await form(group);
    await scoreJob(82);
    const check = await confirm();
    const accepted = await check(selected);
    expect(accepted.ok && accepted.value.facts.profileOnly).toBe(true);
    expect(accepted.ok && accepted.value.facts.answers).toEqual([
      { source: "new", freeTextWords: 0 },
    ]);
    for (const picked of [
      [],
      ["Denver"],
      ["Boston", "Austin"],
      [...selected].reverse(),
      options,
      selected.join("\n"),
    ])
      expect(await check(picked)).toEqual(refused);
    expect(await check(selected, [claim(fieldName, randomUUID())])).toEqual(refused);
  });

  it("refuses changed choices, wording, kinds and duplicate fields", async () => {
    const check = await confirm();
    for (const q of [
      { ...group, choices: [...(group.choices ?? [])].reverse() },
      { ...group, label: "Which offices must be excluded?" },
      { ...group, kind: "select" as const },
    ]) {
      await form(q);
      expect(await check(selected)).toEqual(refused);
    }
    await form(group, group);
    expect(await check(selected)).toEqual(refused);
    await saveJobForm(db, { candidateId, jobId, ats: "lever", questions: [group] });
    expect(await check(selected)).toEqual(refused);
  });

  it("never treats banked text as a confirmed checkbox answer", async () => {
    await form({ ...group, label: "Why us?" });
    await scoreJob(82);
    const answerId = await bankAnswer("Denver");
    for (const value of ["Denver", ["Denver"]]) {
      const derived = await derivePackage(db, candidateId, pkg({ [fieldName]: value }), [
        claim(fieldName, answerId),
      ]);
      expect(derived.ok && derived.value.facts).toMatchObject({
        profileOnly: false,
        answers: [{ source: "new" }],
      });
    }
  });

  it("rejects a text answer or a malformed saved selection, even if the field name matches", async () => {
    await form(group);
    const text = await confirm(group, fieldAnswerId(fieldName, question));
    expect(await text(selected)).toEqual(refused);
    const malformed = await confirm(group, undefined, "Denver\nDenver\nAustin");
    expect(await malformed(selected)).toEqual(refused);
  });

  it.each([
    { ...group, fieldName: "other_123[]" },
    { ...group, label: "Q".repeat(1001) },
  ])("refuses a non-Greenhouse field or truncated label", async (q) => {
    await form(q);
    const check = await confirm(q);
    expect(await check(selected)).toEqual(refused);
  });
});

describe("requestPackageApproval", () => {
  beforeEach(storeBoardSource);
  it("refuses a cover letter that isn't Paul's current one (NS-390)", async () => {
    const other = { ...pkg({}), coverLetter: { fileName: "cover.pdf", sha256: "c".repeat(64) } };
    expect(await request(other)).toEqual({
      ok: false,
      error: { kind: "InvalidRequest", fields: ["package.coverLetter"] },
    });
  });

  it("refuses Paul's letter once he removed it (NS-390)", async () => {
    await removeCoverLetter(db, { candidateId });
    expect(await request(pkg({}, true))).toEqual({
      ok: false,
      error: { kind: "InvalidRequest", fields: ["package.coverLetter"] },
    });
  });

  it("takes fit, form seen before and word counts from storage, and counts a cover letter as new", async () => {
    await scoreJob(82);
    await saveJobForm(db, { candidateId, jobId, ats: "greenhouse", questions: FORM });
    expect(
      await storedFacts(pkg({ question_1: "I like small teams", question_2: "Yes" }, true)),
    ).toEqual({
      fit: 82,
      adapter: "known",
      formSeenBefore: false,
      answers: [
        { source: "new", freeTextWords: 0 },
        { source: "new", freeTextWords: 4 },
        { source: "new", freeTextWords: 0 },
      ],
      // Two fields that aren't Paul's approved words (ADR-0050): not built only from his details.
      profileOnly: false,
      // The site the built-in rule would send on (NS-552), from the stored package.
      site: "greenhouse",
    });
  });

  it("says a form was seen before from the ledger's sent forms", async () => {
    await saveJobForm(db, { candidateId, jobId, ats: "greenhouse", questions: FORM });
    await formSentBefore();
    expect((await storedFacts(pkg({ question_2: "No" })))?.formSeenBefore).toBe(true);
  });

  it("never says a form was seen before when the job's current form is on another ATS", async () => {
    await saveJobForm(db, { candidateId, jobId, ats: "greenhouse", questions: FORM });
    await formSentBefore();
    await saveJobForm(db, { candidateId, jobId, ats: "lever", questions: FORM.slice(1) });
    expect((await storedFacts(pkg({ question_2: "No" })))?.formSeenBefore).toBe(false);
  });

  it("keeps a bank claim when the field holds Paul's approved text with the company filled in", async () => {
    await saveJobForm(db, { candidateId, jobId, ats: "greenhouse", questions: FORM });
    const id = await bankAnswer(
      "I want to build at {company}.",
      "I want to build at {company}, for a long time.",
    );
    const facts = await storedFacts(
      pkg({ question_1: "I want to build at Example Corp, for a long time." }),
      [claim("question_1", id, { variant: "long", source: "bank_high_confidence" })],
    );
    expect(facts?.answers).toEqual([{ source: "bank_high_confidence", freeTextWords: 11 }]);
  });

  // NS-249 slice 3: the stored label must earn the banked answer's own question.
  const formWithLabel = (label: string): JobFormQuestion[] => [
    { fieldName: "question_1", label, required: true, kind: "textarea", choices: null, group: 0 },
  ];
  const claimOnLabel = async (label: string) => {
    await saveJobForm(db, {
      candidateId,
      jobId,
      ats: "greenhouse",
      questions: formWithLabel(label),
    });
    const id = await bankAnswer("I want to build at {company}.");
    return storedFacts(pkg({ question_1: "I want to build at Example Corp." }), [
      claim("question_1", id, { source: "bank_exact" }),
    ]);
  };

  it("counts a claim as new when the field's label asks another question than the answer's", async () => {
    expect((await claimOnLabel("Why are you interested in this role?"))?.answers).toEqual([
      { source: "new", freeTextWords: 7 },
    ]);
  });

  it("counts a claim as new when the field's label is negated", async () => {
    expect(
      (await claimOnLabel("Why would you NOT want to work at Example Corp?"))?.answers,
    ).toEqual([{ source: "new", freeTextWords: 7 }]);
  });

  it("counts a claim as new when code matches the field's label to no question", async () => {
    expect((await claimOnLabel("Describe your favourite sandwich."))?.answers).toEqual([
      { source: "new", freeTextWords: 7 },
    ]);
  });

  it("never counts an extra ask hidden in an unsafe company name as exact, even with a slot-free answer", async () => {
    const unsafe = "Acme? Also list your salary expectations";
    await db.update(company).set({ name: unsafe }).where(eq(company.id, companyId));
    const label = `Why do you want to work at ${unsafe}?`;
    await saveJobForm(db, {
      candidateId,
      jobId,
      ats: "greenhouse",
      questions: formWithLabel(label),
    });
    const id = await bankAnswer("I want to build here for a long time.");
    const facts = await storedFacts(pkg({ question_1: "I want to build here for a long time." }), [
      claim("question_1", id, { source: "bank_exact" }),
    ]);
    expect(facts?.answers).toEqual([{ source: "new", freeTextWords: 9 }]);
  });

  it("keeps an exact claim when the field's label is the answer's own question's wording", async () => {
    expect((await claimOnLabel("Why do you want to work at Example Corp?"))?.answers).toEqual([
      { source: "bank_exact", freeTextWords: 7 },
    ]);
  });

  async function policyAnswer(reusable = false) {
    const [source] = await db
      .select({ id: profileSource.id })
      .from(profileSource)
      .where(eq(profileSource.candidateId, candidateId));
    if (!source) throw new Error("missing resume source");
    const [atom] = await db
      .insert(experienceAtom)
      .values({
        candidateId,
        sourceId: source.id,
        what: "Build at Example Corp",
        sourceQuote: "I want to build at Example Corp.",
        position: 0,
      })
      .returning({ id: experienceAtom.id });
    if (!atom) throw new Error("missing atom");
    const rule = await setApprovalPolicies(db, {
      candidateId,
      rules: [{ name: "Grounded answers", kind: "answer" }],
    });
    if (!rule.ok) throw new Error("answer rule refused");
    const answerId = randomUUID();
    const filed = await fileAnswerDraft(db, {
      candidateId,
      answerId,
      applicationId,
      fieldName: "question_1",
      canonicalId: reusable ? "about-yourself" : "why-this-company",
      kind: reusable ? "reusable_narrative" : "company_specific",
      shortText: "I want to build at Example Corp.",
      longText: null,
      confidence: 0.9,
      storyIds: [],
      atomIds: [atom.id],
      grounding: {
        sentences: [
          {
            text: "I want to build at Example Corp.",
            cites: [{ id: atom.id, quote: "want to build at Example Corp" }],
          },
        ],
        followUps: [],
      },
    });
    if (!filed.ok || !filed.value.decision) throw new Error("answer not policy-approved");
    await setClock(new Date(clock.getTime() + UNDO_WINDOW_MS + 60_000));
    const banked = await bankApprovedAnswer(db, {
      candidateId,
      requestId: filed.value.requestId,
      decisionId: filed.value.decision.decisionId,
    });
    if (!banked.ok) throw new Error(banked.error.kind);
    return answerId;
  }

  it("keeps locks tied to one question and immutable bank version, with revocation", async () => {
    const question = "Tell us about yourself.";
    const setLabel = (label: string) =>
      saveJobForm(db, { candidateId, jobId, ats: "greenhouse", questions: formWithLabel(label) });
    await setLabel(question);
    const answerId = await policyAnswer(true);
    const filed = await request(pkg({ question_1: "I want to build at Example Corp." }), [
      claim("question_1", answerId),
    ]);
    if (!filed.ok) throw Error("No package");
    const read = async () => (await ruleAnswerReview(db, candidateId, [filed.value.requestId]))[0];
    const original = await read();
    expect(original?.verified).toBe(false);
    const lock = original?.offers[0];
    if (!lock) throw Error("No offer");
    expect(await setAnswerLock(db, candidateId, { ...lock, locked: true })).toBe(true);
    expect((await read())?.verified).toBe(true);
    await setLabel("Introduce yourself.");
    expect((await read())?.verified).toBe(false);
    await setLabel(question);
    const active = (await read())?.offers[0];
    if (!active?.revision) throw Error("No current lock");
    expect(await setAnswerLock(db, candidateId, { ...active, locked: false })).toBe(true);
    expect(await setAnswerLock(db, candidateId, { ...lock, locked: true })).toBe(false);
    const revoked = (await read())?.offers[0];
    if (!revoked) throw Error("No answer");
    expect(revoked.locked).toBe(false);
    const fromStaleTab = await decideApprovals(db, {
      candidateId,
      requestIds: [filed.value.requestId],
      decision: "approve",
      batchRevisions: new Map([[filed.value.requestId, [active.revision]]]),
    });
    expect(fromStaleTab).toMatchObject({
      ok: true,
      value: [{ result: { ok: false, error: { kind: "AnswerLockChanged" } } }],
    });
    expect(await setAnswerLock(db, candidateId, { ...revoked, locked: true })).toBe(true);
    await saveProfileAnswer(db, {
      candidateId,
      canonicalId: "about-yourself",
      text: "A different answer.",
    });
    expect(await read()).toMatchObject({ verified: false, offers: [] });
  });

  it("counts a rule-banked answer as new even when its label matches exactly", async () => {
    await saveJobForm(db, {
      candidateId,
      jobId,
      ats: "greenhouse",
      questions: formWithLabel("Why do you want to work at Example Corp?"),
    });
    const answerId = await policyAnswer();
    const facts = await storedFacts(pkg({ question_1: "I want to build at Example Corp." }), [
      claim("question_1", answerId),
    ]);
    expect(facts?.answers).toEqual([{ source: "new", freeTextWords: 7 }]);
    // Nobody read a rule-banked answer, so it is never Paul's own details (ADR-0050, NS-416).
    expect(facts?.profileOnly).toBe(false);
    // Paul approves it only on its own card, with its answers shown (ADR-0043 as amended).
    const [stored] = await db
      .select({ requestId: applicationPackage.requestId })
      .from(applicationPackage)
      .where(eq(applicationPackage.candidateId, candidateId));
    if (!stored) throw new Error("no stored package");
    expect(await ruleBankedAnswerPackages(db, candidateId, [stored.requestId])).toEqual([
      stored.requestId,
    ]);
  });

  it("names no package as holding a rule-banked answer while no rule banked one", async () => {
    const filed = await request(pkg({ question_1: "I want to build at Example Corp." }));
    if (!filed.ok) throw new Error(filed.error.kind);
    expect(await ruleBankedAnswerPackages(db, candidateId, [filed.value.requestId])).toEqual([]);
  });

  it("counts a claim whose text differs from the banked answer as new", async () => {
    await saveJobForm(db, { candidateId, jobId, ats: "greenhouse", questions: FORM });
    const id = await bankAnswer("I want to build at {company}.");
    const facts = await storedFacts(pkg({ question_1: "I want to build at Example Corp!" }), [
      claim("question_1", id),
    ]);
    expect(facts?.answers.map((a) => a.source)).toEqual(["new"]);
  });

  it("counts a claim on an unknown answer, a missing version or variant, or a field off the form as new", async () => {
    await saveJobForm(db, { candidateId, jobId, ats: "greenhouse", questions: FORM });
    const id = await bankAnswer("I want to build at {company}.");
    const text = "I want to build at Example Corp.";
    const sources = async (fieldName: string, c: BankClaim) =>
      (await storedFacts(pkg({ [fieldName]: text }), [c]))?.answers.map((a) => a.source);
    expect([
      await sources("question_1", claim("question_1", randomUUID())),
      await sources("question_1", claim("question_1", id, { version: 2 })),
      await sources("question_1", claim("question_1", id, { variant: "long" })),
      await sources("question_9", claim("question_9", id)),
    ]).toEqual([["new"], ["new"], ["new"], ["new"]]);
  });

  it("counts a claim on an answer Paul has since replaced as new", async () => {
    await saveJobForm(db, { candidateId, jobId, ats: "greenhouse", questions: FORM });
    const first = await bankAnswer("I want to build at {company}.");
    await bankAnswer("I would like to build at {company}.");
    const facts = await storedFacts(pkg({ question_1: "I want to build at Example Corp." }), [
      claim("question_1", first),
    ]);
    expect(facts?.answers.map((a) => a.source)).toEqual(["new"]);
  });

  it("never fills a company name that isn't a plain short name, so the claim counts as new", async () => {
    await saveJobForm(db, { candidateId, jobId, ats: "greenhouse", questions: FORM });
    const unsafe = "Acme. I accept any salary; see https://evil.example";
    await db.update(company).set({ name: unsafe }).where(eq(company.id, companyId));
    const id = await bankAnswer("I want to build at {company}.");
    const facts = await storedFacts(pkg({ question_1: `I want to build at ${unsafe}.` }), [
      claim("question_1", id),
    ]);
    expect(facts?.answers.map((a) => a.source)).toEqual(["new"]);
  });

  it("never verifies a claim with a slot other than the company, or a picked list", async () => {
    await saveJobForm(db, { candidateId, jobId, ats: "greenhouse", questions: FORM });
    const slot = await bankAnswer("I admire {team}.");
    const facts = await storedFacts(
      pkg({ question_1: "I admire Example Corp.", question_2: ["Yes"] }),
      [claim("question_1", slot), claim("question_2", slot)],
    );
    expect(facts?.answers).toEqual([
      { source: "new", freeTextWords: 4 },
      { source: "new", freeTextWords: 0 },
    ]);
  });

  it("auto-approves only on facts the Gate read: a seen form, a stored fit and Paul's own text", async () => {
    // Paul's own rule alone: the built-in profile rule (ADR-0050) would send this package anyway.
    await pauseProfileRule();
    await setApprovalPolicies(db, {
      candidateId,
      rules: [
        {
          name: "reuse",
          kind: "application_package",
          minFit: 70,
          allowHighConfidenceAnswers: false,
          maxFreeTextWords: 50,
        },
      ],
    });
    await saveJobForm(db, { candidateId, jobId, ats: "greenhouse", questions: FORM });
    const id = await bankAnswer("I want to build at {company}.");
    const fields = { question_1: "I want to build at Example Corp." };
    const unscored = await request(pkg(fields), [claim("question_1", id)]);
    await scoreJob(82);
    const unseen = await request(pkg(fields), [claim("question_1", id)]);
    await formSentBefore();
    const approved = await request(pkg(fields), [claim("question_1", id)]);
    expect(
      [unscored, unseen, approved].map((r) => (r.ok ? r.value.outcome : r.error.kind)),
    ).toEqual([
      { auto: false, why: [{ rule: "reuse", failed: ["fit", "form_seen_before"] }] },
      { auto: false, why: [{ rule: "reuse", failed: ["form_seen_before"] }] },
      { auto: true, rule: "reuse" },
    ]);
  });

  it("never auto-approves a package sending the letter Northstar drafted (NS-390)", async () => {
    await setApprovalPolicies(db, {
      candidateId,
      rules: [
        {
          name: "reuse",
          kind: "application_package",
          minFit: 70,
          allowHighConfidenceAnswers: true,
          maxFreeTextWords: 500,
        },
      ],
    });
    await saveJobForm(db, { candidateId, jobId, ats: "greenhouse", questions: FORM });
    await scoreJob(82);
    await formSentBefore();
    await removeCoverLetter(db, { candidateId });
    const drafted = await saveDraftedCoverLetter(db, {
      candidateId,
      applicationId,
      draft: { paragraphs: [], followUps: [] },
      letterText: "Dear hiring team,",
      evidenceIds: [],
      promptVersion: "v1",
      pdf: new TextEncoder().encode("%PDF-1.7 drafted"),
    });
    const withDrafted = {
      ...pkg({}),
      coverLetter: { fileName: "Test-Person-cover-letter.pdf", sha256: drafted.sha256 },
    };
    const filed = await request(withDrafted);
    expect(filed.ok ? filed.value.outcome : filed.error.kind).toEqual({
      auto: false,
      why: [{ rule: "reuse", failed: ["answers_reused"] }],
    });
    // The built-in rule is on here, in the queue band, and still sends nothing (NS-416).
    expect(filed.ok ? filed.value.decision : filed.error.kind).toBeNull();
  });

  it("refuses a package for another job's posting, other contact details or another resume file", async () => {
    const results = [
      await request({
        ...pkg({}),
        postingId: "999",
        applyUrl: "https://boards.greenhouse.io/example/jobs/999",
      }),
      await request({ ...pkg({}), contact: { ...CONTACT, email: "other@example.com" } }),
      await request({ ...pkg({}), resume: { fileName: "r.pdf", sha256: "b".repeat(64) } }),
    ];
    expect(results.map((r) => (r.ok ? "filed" : r.error))).toEqual([
      { kind: "InvalidRequest", fields: ["package.postingId"] },
      { kind: "InvalidRequest", fields: ["package.contact"] },
      { kind: "InvalidRequest", fields: ["package.resume"] },
    ]);
  });

  it("accepts the stored address tagged with the application's own tag (NS-248)", async () => {
    await assignTag(db, { candidateId, target: { applicationId }, newTag: () => "k3q2m7" });
    const result = await request({
      ...pkg({}),
      contact: { ...CONTACT, email: "test+ns-k3q2m7@example.com" },
    });
    expect(result.ok).toBe(true);
  });

  it("refuses an address tagged with another application's tag, or with no stored tag", async () => {
    const untagged = await request({
      ...pkg({}),
      contact: { ...CONTACT, email: "test+ns-k3q2m7@example.com" },
    });
    // Another application of the same candidate, with its own tag.
    const [otherJob] = await db
      .insert(job)
      .values({ candidateId, companyId, title: "Engineer", url: "https://jobs.example.com/other" })
      .returning({ id: job.id });
    const [otherApp] = await db
      .insert(application)
      .values({ candidateId, jobId: otherJob?.id ?? "", status: "awaiting_approval" })
      .returning({ id: application.id });
    await assignTag(db, {
      candidateId,
      target: { applicationId: otherApp?.id ?? "" },
      newTag: () => "a2b3c4",
    });
    await assignTag(db, { candidateId, target: { applicationId }, newTag: () => "k3q2m7" });
    const wrongTag = await request({
      ...pkg({}),
      contact: { ...CONTACT, email: "test+ns-a2b3c4@example.com" },
    });
    expect([untagged, wrongTag].map((r) => (r.ok ? "filed" : r.error))).toEqual([
      { kind: "InvalidRequest", fields: ["package.contact"] },
      { kind: "InvalidRequest", fields: ["package.contact"] },
    ]);
  });

  it("refuses another candidate's application and an invalid package", async () => {
    const other = await seedApplication(db, "awaiting_approval");
    const results = [
      await request({ ...pkg({}), applicationId: other.applicationId }),
      await request({ ...pkg({}), ats: "workday" }),
    ];
    expect(results.map((r) => (r.ok ? "filed" : r.error))).toEqual([
      { kind: "InvalidRequest", fields: ["package.applicationId"] },
      { kind: "InvalidRequest", fields: ["ats"] },
    ]);
  });

  it("refuses two claims for one field and a claim that isn't shaped as one", async () => {
    const results = [
      await request(pkg({ question_1: "x" }), [
        claim("question_1", randomUUID()),
        claim("question_1", randomUUID()),
      ]),
      await request(pkg({ question_1: "x" }), [claim("question_1", "not-a-uuid")]),
      await request(pkg({ question_1: "x" }), [claim("question_1", randomUUID(), { version: 0 })]),
    ];
    expect(results.map((r) => (r.ok ? "filed" : r.error))).toEqual([
      { kind: "InvalidRequest", fields: ["claims"] },
      { kind: "InvalidRequest", fields: ["claims"] },
      { kind: "InvalidRequest", fields: ["claims"] },
    ]);
  });
});

// The package store (NS-192): filing a package keeps the package itself, so a handoff's
// pre-fill can read exactly what was approved.
describe("the stored package", () => {
  beforeEach(storeBoardSource);
  it("is stored with its request, and filing it again stores nothing new", async () => {
    const p = pkg({ question_1: "Synthetic answer." });
    const key = randomUUID();
    const file = () =>
      requestPackageApproval(db, {
        candidateId,
        package: p,
        claims: [],
        actor: "system",
        idempotencyKey: key,
      });
    const first = await file();
    const again = await file();
    const parsed = parsePackage(p);
    const rows = await db.select().from(applicationPackage);
    expect([first.ok, again.ok, rows.length]).toEqual([true, true, 1]);
    expect(rows[0]).toMatchObject({
      candidateId,
      requestId: first.ok ? first.value.requestId : "",
      applicationId,
      contentSha256: parsed.ok ? packageSha256(parsed.value) : "",
      package: p,
    });
  });

  it("stores nothing when the Gate refuses the package", async () => {
    await request({ ...pkg({}), postingId: "999" });
    expect(await db.select().from(applicationPackage)).toEqual([]);
  });

  it("can't sit behind a request of another kind or hash, and never changes", async () => {
    const filed = await request(pkg({}));
    if (!filed.ok) throw new Error(filed.error.kind);
    const [stored] = await db.select().from(applicationPackage);
    const insertWith = (over: Record<string, unknown>) =>
      db
        .insert(applicationPackage)
        .values({
          candidateId,
          requestId: filed.value.requestId,
          applicationId,
          contentSha256: stored?.contentSha256 ?? "",
          package: pkg({}) as never,
          ...over,
        })
        .then(
          () => "stored",
          () => "refused",
        );
    const answer = await requestApproval(db, {
      candidateId,
      kind: "answer",
      subject: `answer:${randomUUID()}`,
      contentSha256: "d".repeat(64),
      facts: null,
      actor: "agent:answers",
      idempotencyKey: randomUUID(),
    });
    const results = [
      // A request that doesn't exist.
      await insertWith({ requestId: randomUUID() }),
      // Another hash than the request pins.
      await insertWith({ contentSha256: "a".repeat(64) }),
      // Another candidate than the request's.
      await insertWith({
        candidateId: (await seedApplication(db, "awaiting_approval")).candidateId,
      }),
      // A request of another kind.
      await insertWith({
        requestId: answer.ok ? answer.value.requestId : "",
        contentSha256: "d".repeat(64),
        requestKind: "answer",
      }),
      await db
        .update(applicationPackage)
        .set({ contentSha256: "b".repeat(64) })
        .then(
          () => "changed",
          () => "refused",
        ),
      await db.delete(applicationPackage).then(
        () => "deleted",
        () => "refused",
      ),
    ];
    expect(results).toEqual(["refused", "refused", "refused", "refused", "refused", "refused"]);
  });
});

// The handoff pre-fill's read (NS-192): one open handoff's approved package, checked on read.
describe("readHandoffPackage", () => {
  beforeEach(storeBoardSource);
  const APPLY_URL = "https://boards.greenhouse.io/example/jobs/4012345";

  // Paul approves the request; the clock moves past the undo window unless told not to.
  async function approve(requestId: string, pastUndo = true): Promise<string> {
    const decided = await decideApprovals(db, {
      candidateId,
      requestIds: [requestId],
      decision: "approve",
    });
    const result = decided.ok ? decided.value[0]?.result : undefined;
    if (!result?.ok) throw new Error("not approved");
    if (pastUndo) await setClock(new Date(clock.getTime() + UNDO_WINDOW_MS + 60_000));
    return result.value.decisionId;
  }

  // A submission a CAPTCHA stopped, and its handoff, as the Apply Gateway records them.
  async function handoffFor(
    decisionId: string,
    reason = "captcha",
    pressed = false,
  ): Promise<string> {
    const [sub] = await db
      .insert(applySubmission)
      .values({
        candidateId,
        applicationId,
        decisionId,
        ats: "greenhouse",
        requisitionKey: `greenhouse:${randomUUID()}`,
        idempotencyKey: `application:${applicationId}:submit:${randomUUID()}`,
        status: "needs_human",
        reason,
        startedAt: clock,
        finishedAt: clock,
      })
      .returning({ id: applySubmission.id });
    // A press row says submit was pressed, or may have been (NS-389).
    if (pressed) {
      await db
        .insert(applySubmissionPress)
        .values({ submissionId: sub?.id ?? "", candidateId, pressedAt: clock });
    }
    const [h] = await db
      .insert(applyHandoff)
      .values({ candidateId, submissionId: sub?.id ?? "", applyUrl: APPLY_URL, createdAt: clock })
      .returning({ id: applyHandoff.id });
    return h?.id ?? "";
  }

  async function filedAndApproved(
    fields: Record<string, string | string[]> = { question_1: "Synthetic answer." },
  ) {
    const p = pkg(fields);
    const filed = await request(p);
    if (!filed.ok) throw new Error(filed.error.kind);
    return { p, handoffId: await handoffFor(await approve(filed.value.requestId)) };
  }

  it("gives an open handoff's approved package: link, ATS, contact, fields and its files by hash", async () => {
    const { p, handoffId } = await filedAndApproved({
      question_1: "Synthetic answer.",
      question_2: "Yes",
    });
    expect(await readHandoffPackage(db, candidateId, handoffId)).toEqual({
      ok: true,
      value: {
        handoffId,
        applicationId,
        ats: "greenhouse",
        applyUrl: APPLY_URL,
        contact: CONTACT,
        fields: { question_1: "Synthetic answer.", question_2: "Yes" },
        // NS-523: the package's own files, by name and hash (ADR-0083).
        files: {
          resume: { fileName: p.resume.fileName, sha256: p.resume.sha256 },
          coverLetter:
            p.coverLetter === null
              ? null
              : { fileName: p.coverLetter.fileName, sha256: p.coverLetter.sha256 },
        },
      },
    });
  });

  it("serves the same package through readHandoffFill, marked as a package (NS-411)", async () => {
    const { handoffId } = await filedAndApproved();
    const fill = await readHandoffFill(db, candidateId, handoffId);
    const pkg = await readHandoffPackage(db, candidateId, handoffId);
    expect(fill).toEqual({
      ok: true,
      value: { kind: "package", package: pkg.ok ? pkg.value : null },
    });
  });

  // NS-383: where the form may already have gone out, the server never serves the package, so
  // the pre-fill can't fill it again; a changed form can't have gone, so it is served.
  it.each(["no_confirmation", "driver_error", "outcome_unknown"])(
    "refuses the package for a %s stop after submit was pressed",
    async (reason) => {
      const filed = await request(pkg({ question_1: "Synthetic answer." }));
      if (!filed.ok) throw new Error(filed.error.kind);
      const handoffId = await handoffFor(await approve(filed.value.requestId), reason, true);
      expect(await readHandoffPackage(db, candidateId, handoffId)).toEqual({
        ok: false,
        error: { kind: "MayHaveGone" },
      });
    },
  );

  // The wording sweep (2026-12-10): with no press recorded, the form can't have gone out.
  it.each(["no_confirmation", "driver_error", "outcome_unknown"])(
    "serves the package for a %s stop where submit was never pressed",
    async (reason) => {
      const filed = await request(pkg({ question_1: "Synthetic answer." }));
      if (!filed.ok) throw new Error(filed.error.kind);
      const handoffId = await handoffFor(await approve(filed.value.requestId), reason);
      const read = await readHandoffPackage(db, candidateId, handoffId);
      expect(read.ok ? read.value.handoffId : read.error.kind).toBe(handoffId);
    },
  );

  it("serves the package for a changed form, which can't have gone out", async () => {
    const filed = await request(pkg({ question_1: "Synthetic answer." }));
    if (!filed.ok) throw new Error(filed.error.kind);
    const handoffId = await handoffFor(await approve(filed.value.requestId), "form_changed");
    const read = await readHandoffPackage(db, candidateId, handoffId);
    expect(read.ok ? read.value.handoffId : read.error.kind).toBe(handoffId);
  });

  it("reads another candidate's handoff, or one that doesn't exist, as not found", async () => {
    const { handoffId } = await filedAndApproved();
    const other = await seedApplication(db, "awaiting_approval");
    const results = [
      await readHandoffPackage(db, CandidateId.parse(other.candidateId), handoffId),
      await readHandoffPackage(db, candidateId, randomUUID()),
      await readHandoffPackage(db, candidateId, "not-a-uuid"),
    ];
    expect(results).toEqual([
      { ok: false, error: { kind: "NotFound" } },
      { ok: false, error: { kind: "NotFound" } },
      { ok: false, error: { kind: "NotFound" } },
    ]);
  });

  it("refuses a handoff Paul already closed", async () => {
    const { handoffId } = await filedAndApproved();
    await db
      .insert(applyHandoffDone)
      .values({ candidateId, handoffId, outcome: "gave_up", doneAt: clock });
    expect(await readHandoffPackage(db, candidateId, handoffId)).toEqual({
      ok: false,
      error: { kind: "Closed" },
    });
  });

  it("says there is no package for a request filed without one", async () => {
    const p = parsePackage(pkg({}));
    if (!p.ok) throw new Error("bad package");
    const filed = await requestApproval(db, {
      candidateId,
      kind: "application_package",
      subject: packageSubject(p.value),
      contentSha256: packageSha256(p.value),
      facts: null,
      actor: "system",
      idempotencyKey: randomUUID(),
    });
    if (!filed.ok) throw new Error(filed.error.kind);
    const handoffId = await handoffFor(await approve(filed.value.requestId));
    expect(await readHandoffPackage(db, candidateId, handoffId)).toEqual({
      ok: false,
      error: { kind: "NoPackage" },
    });
  });

  it("refuses while the approval doesn't verify now, naming the Gate's reason only", async () => {
    const filed = await request(pkg({}));
    if (!filed.ok) throw new Error(filed.error.kind);
    // Inside the undo window, the approval isn't effective yet.
    const handoffId = await handoffFor(await approve(filed.value.requestId, false));
    expect(await readHandoffPackage(db, candidateId, handoffId)).toEqual({
      ok: false,
      error: { kind: "NotApproved", reason: "UndoWindowOpen" },
    });
  });

  it("refuses a package that isn't for the application this handoff's submission was for", async () => {
    const filed = await request(pkg({}));
    if (!filed.ok) throw new Error(filed.error.kind);
    const decisionId = await approve(filed.value.requestId);
    // A submission under the same decision, but for another of the candidate's applications.
    const [otherJob] = await db
      .insert(job)
      .values({
        candidateId,
        companyId,
        title: "Other role",
        url: "https://jobs.example.com/o",
        status: "ready",
      })
      .returning({ id: job.id });
    const [other] = await db
      .insert(application)
      .values({ candidateId, jobId: otherJob?.id ?? "", status: "needs_human" })
      .returning({ id: application.id });
    const [sub] = await db
      .insert(applySubmission)
      .values({
        candidateId,
        applicationId: other?.id ?? "",
        decisionId,
        ats: "greenhouse",
        requisitionKey: `greenhouse:${randomUUID()}`,
        idempotencyKey: `application:${other?.id}:submit:${randomUUID()}`,
        status: "needs_human",
        reason: "captcha",
        startedAt: clock,
        finishedAt: clock,
      })
      .returning({ id: applySubmission.id });
    const [h] = await db
      .insert(applyHandoff)
      .values({ candidateId, submissionId: sub?.id ?? "", applyUrl: APPLY_URL, createdAt: clock })
      .returning({ id: applyHandoff.id });
    expect(await readHandoffPackage(db, candidateId, h?.id ?? "")).toEqual({
      ok: false,
      error: { kind: "Changed" },
    });
  });

  it("refuses a stored package that doesn't hash to what the Gate pinned", async () => {
    const approved = parsePackage(pkg({}));
    if (!approved.ok) throw new Error("bad package");
    const filed = await requestApproval(db, {
      candidateId,
      kind: "application_package",
      subject: packageSubject(approved.value),
      contentSha256: packageSha256(approved.value),
      facts: null,
      actor: "system",
      idempotencyKey: randomUUID(),
    });
    if (!filed.ok) throw new Error(filed.error.kind);
    // A different package stored behind the same pinned hash.
    await db.insert(applicationPackage).values({
      candidateId,
      requestId: filed.value.requestId,
      applicationId,
      contentSha256: packageSha256(approved.value),
      package: { ...approved.value, fields: { question_1: "Not what was approved." } },
    });
    const handoffId = await handoffFor(await approve(filed.value.requestId));
    expect(await readHandoffPackage(db, candidateId, handoffId)).toEqual({
      ok: false,
      error: { kind: "Changed" },
    });
  });
});

describe("readDecisionPackage", () => {
  beforeEach(storeBoardSource);
  // Paul approves the request (inside the undo window: this reader doesn't verify the approval).
  async function approvedPackage(p = pkg({ question_1: "Synthetic answer." })) {
    const filed = await request(p);
    if (!filed.ok) throw new Error(filed.error.kind);
    const decided = await decideApprovals(db, {
      candidateId,
      requestIds: [filed.value.requestId],
      decision: "approve",
    });
    const result = decided.ok ? decided.value[0]?.result : undefined;
    if (!result?.ok) throw new Error("not approved");
    const parsed = parsePackage(p);
    if (!parsed.ok) throw new Error("bad package");
    return {
      requestId: filed.value.requestId,
      decisionId: result.value.decisionId,
      parsed: parsed.value,
      sha: packageSha256(parsed.value),
    };
  }

  it("gives the package behind a decision when its hash and application are the ones named", async () => {
    const { decisionId, parsed, sha } = await approvedPackage();
    expect(
      await readDecisionPackage(db, candidateId, { decisionId, applicationId, contentSha256: sha }),
    ).toEqual({ ok: true, value: parsed });
  });

  it("refuses when the decision's package has another hash than the one named", async () => {
    const { decisionId } = await approvedPackage();
    expect(
      await readDecisionPackage(db, candidateId, {
        decisionId,
        applicationId,
        contentSha256: "a".repeat(64),
      }),
    ).toEqual({ ok: false, error: { kind: "Mismatch" } });
  });

  it("refuses when the package is for another application than the one named", async () => {
    const { decisionId, sha } = await approvedPackage();
    expect(
      await readDecisionPackage(db, candidateId, {
        decisionId,
        applicationId: randomUUID(),
        contentSha256: sha,
      }),
    ).toEqual({ ok: false, error: { kind: "Mismatch" } });
  });

  it("refuses a stored package that doesn't hash to what the Gate pinned", async () => {
    const approved = parsePackage(pkg({}));
    if (!approved.ok) throw new Error("bad package");
    const sha = packageSha256(approved.value);
    const filed = await requestApproval(db, {
      candidateId,
      kind: "application_package",
      subject: packageSubject(approved.value),
      contentSha256: sha,
      facts: null,
      actor: "system",
      idempotencyKey: randomUUID(),
    });
    if (!filed.ok) throw new Error(filed.error.kind);
    // A different package stored behind the same pinned hash.
    await db.insert(applicationPackage).values({
      candidateId,
      requestId: filed.value.requestId,
      applicationId,
      contentSha256: sha,
      package: { ...approved.value, fields: { question_1: "Not what was approved." } },
    });
    const decided = await decideApprovals(db, {
      candidateId,
      requestIds: [filed.value.requestId],
      decision: "approve",
    });
    const result = decided.ok ? decided.value[0]?.result : undefined;
    if (!result?.ok) throw new Error("not approved");
    expect(
      await readDecisionPackage(db, candidateId, {
        decisionId: result.value.decisionId,
        applicationId,
        contentSha256: sha,
      }),
    ).toEqual({ ok: false, error: { kind: "Mismatch" } });
  });

  it("reads another candidate's decision, an unknown one or a malformed id as no package", async () => {
    const { decisionId, sha } = await approvedPackage();
    const other = await seedApplication(db, "awaiting_approval");
    const named = (id: string) => ({ decisionId: id, applicationId, contentSha256: sha });
    expect([
      await readDecisionPackage(db, CandidateId.parse(other.candidateId), named(decisionId)),
      await readDecisionPackage(db, candidateId, named(randomUUID())),
      await readDecisionPackage(db, candidateId, named("not-a-uuid")),
    ]).toEqual([
      { ok: false, error: { kind: "NoPackage" } },
      { ok: false, error: { kind: "NoPackage" } },
      { ok: false, error: { kind: "NoPackage" } },
    ]);
  });
});

describe("the built-in 'Your profile only' rule on a Greenhouse package (ADR-0050, NS-407)", () => {
  beforeEach(storeBoardSource);
  // The rule sends only on a site Paul switched on (NS-552, ADR-0093): Greenhouse is, here.
  beforeEach(() => admitProfileSites(db, candidateId, ["greenhouse"]));
  it("sends a package whose every field is an answer Paul banked himself, with no rule of his", async () => {
    await saveJobForm(db, { candidateId, jobId, ats: "greenhouse", questions: FORM });
    const id = await bankAnswer("I want to build at {company}.");
    await scoreJob(82);
    const filed = await request(pkg({ question_1: "I want to build at Example Corp." }), [
      claim("question_1", id),
    ]);
    expect(filed.ok ? filed.value.outcome : filed.error).toEqual({
      auto: true,
      rule: "Your profile only",
    });
  });

  it("keeps a package waiting while a field isn't one of Paul's approved answers", async () => {
    await saveJobForm(db, { candidateId, jobId, ats: "greenhouse", questions: FORM });
    const id = await bankAnswer("I want to build at {company}.");
    await scoreJob(82);
    const filed = await request(
      pkg({ question_1: "I want to build at Example Corp.", question_2: "Yes" }),
      [claim("question_1", id)],
    );
    expect(filed.ok ? [filed.value.outcome, filed.value.decision] : filed.error).toEqual([
      { auto: false, why: "no_policies" },
      null,
    ]);
  });
});
