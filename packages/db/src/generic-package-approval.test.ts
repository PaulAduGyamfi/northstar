import { randomUUID } from "node:crypto";
import {
  CandidateId,
  fieldAnswerId,
  type GenericApplicationPackage,
  type GenericFormPage,
  genericChoiceAnswerId,
  genericPackageSha256,
  genericSelectionId,
  type MappedField,
  ORACLE_EMAIL_LOCATOR,
  oracleEmailPage,
  PACKAGE_TENANT_KEY_PATTERN,
  type PackageFacts,
  PROFILE_SEND_SWITCH,
  PROFILE_SITE_DAILY_LIMIT,
  UNDO_WINDOW_MS,
} from "@northstar/domain";
import { eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { setAddress } from "./address-write.js";
import { fileAnswerDraft } from "./answer-draft-write.js";
import { answerContentSha256, saveApprovedAnswer } from "./answer-write.js";
import { missingPackages, readDecisionPackage } from "./application-package-read.js";
import { approvalRequest } from "./approval-schema.js";
import {
  decideApprovals,
  listPendingApprovals,
  requestApproval,
  setApprovalPolicies,
} from "./approval-write.js";
import { setConsentPolicy } from "./consent-write.js";
import { setContact } from "./contact-write.js";
import type { Db } from "./db.js";
import { searchPreference } from "./fit-schema.js";
import { PREFERENCE_DEFAULTS, saveFitScore, savePreferences } from "./fit-write.js";
import { deriveGenericPackage, requestGenericPackageApproval } from "./generic-package-approval.js";
import {
  genericPackageRequests,
  genericPackageSites,
  readGenericPackageView,
} from "./generic-package-read.js";
import { genericApplicationPackage } from "./generic-package-schema.js";
import { readGenericTickContext, tickGenericLaterValues } from "./generic-package-tick.js";
import { setKillSwitch } from "./kill-switch-write.js";
import { assignTag } from "./mail-link-write.js";
import { readPackageInputs } from "./package-read.js";
import { readPackageResume } from "./package-resume-read.js";
import { readApplicationHistories } from "./pipeline-read.js";
import { education, profileSource } from "./profile-schema.js";
import { writeProfileImport } from "./profile-write.js";
import { jobSource } from "./schema.js";
import { setProfileSetting } from "./settings-write.js";
import { saveTailoredResume } from "./tailor-write.js";
import {
  beginAccountCreation,
  markAccountPaulOwned,
  moveAccount,
  registerTenant,
} from "./tenant-write.js";
import { packageFixture } from "./test/package-fixture.js";
import { admitProfileSites, createReusableTestDb, seedApplication } from "./test/pglite.js";
import { TENANT_KEY_PATTERN } from "./vault-schema.js";

// The Gate files a general form filler package (NS-316 slice 5, ADR-0034): every value resolved
// again from storage, the facts derived here, and never an automatic approval. Synthetic data only;
// the seeded company is "Example Corp".

const NOW = new Date("2026-12-02T12:00:00Z");

let db: Db;
let close: () => Promise<void>;
let candidateId: CandidateId;
let applicationId: string;
let jobId: string;
let sourceId = "";
let resumeSha = "";

const CONTACT = { firstName: "Test", lastName: "Person", email: "test@example.com", phone: null };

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

beforeEach(async () => {
  const seeded = await seedApplication(db, "queued");
  candidateId = CandidateId.parse(seeded.candidateId);
  applicationId = seeded.applicationId;
  jobId = seeded.jobId;
  await setClock(NOW);
  await storeJobInputs();
});

let clock = NOW;
async function setClock(at: Date): Promise<void> {
  clock = at;
  await db.execute(sql`select set_config('northstar.gate_test_now', ${at.toISOString()}, false)`);
}

// The job's own career site, Paul's contact, a tailored PDF and one setting.
async function storeJobInputs(): Promise<void> {
  await db.insert(jobSource).values({
    candidateId,
    jobId,
    url: "https://careers.example.com/jobs/42",
    method: "jsonld",
    ats: null,
    atsPostingId: null,
  });
  await setContact(db, { candidateId, contact: CONTACT });
  await setProfileSetting(db, {
    candidateId,
    field: "work_authorization",
    qualifier: "United States",
    value: "yes",
  });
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
}

const PAGE: GenericFormPage = {
  actionHost: "careers.example.com",
  method: "post",
  fields: [
    {
      locator: "first_name",
      kind: "text",
      required: true,
      label: "First name",
      options: [],
      maxLength: 100,
    },
    {
      locator: "authorized",
      kind: "select",
      required: true,
      label: "Are you authorized to work in the United States?",
      options: ["Yes", "No"],
      maxLength: null,
    },
    {
      locator: "why",
      kind: "textarea",
      required: false,
      label: "Why this company?",
      options: [],
      maxLength: 500,
    },
    { locator: "cv", kind: "file", required: true, label: "Resume", options: [], maxLength: null },
  ],
};

const NAME: MappedField = {
  locator: "first_name",
  key: { source: "contact", field: "firstName" },
  optionIndex: null,
  value: "Test",
};
const AUTHORIZED: MappedField = {
  locator: "authorized",
  key: { source: "setting", field: "work_authorization", qualifier: "United States" },
  optionIndex: 0,
  value: "Yes",
};
const CV: MappedField = {
  locator: "cv",
  key: { source: "file", file: "resume" },
  optionIndex: null,
  value: "Test-Person-resume.pdf",
};

const genericPkg = (
  fields: MappedField[] = [NAME, AUTHORIZED, CV],
  over: Partial<GenericApplicationPackage> = {},
): GenericApplicationPackage => ({
  packageId: randomUUID(),
  applicationId,
  ats: "generic",
  applyUrl: "https://careers.example.com/jobs/42/apply",
  contact: CONTACT,
  resume: { fileName: "Test-Person-resume.pdf", sha256: resumeSha },
  firstPage: { page: PAGE, fields },
  laterPageValues: [
    { key: { source: "contact", field: "email" }, value: CONTACT.email, maxUses: 1 },
  ],
  ...over,
});

const request = (p: unknown, idempotencyKey: string = randomUUID()) =>
  requestGenericPackageApproval(db, { candidateId, package: p, actor: "system", idempotencyKey });

const refusal = async (p: unknown) => {
  const result = await request(p);
  return result.ok ? "filed" : result.error;
};

async function storedFacts(p: unknown): Promise<PackageFacts | null> {
  const filed = await request(p);
  if (!filed.ok) throw new Error(filed.error.kind);
  const [row] = await db
    .select({ facts: approvalRequest.facts })
    .from(approvalRequest)
    .where(eq(approvalRequest.id, filed.value.requestId));
  return row?.facts ?? null;
}

// One banked answer to "why this company" (version 1), approved through the Gate as the bank does.
async function bankAnswer(shortText: string, longText: string | null = null): Promise<void> {
  const answerId = randomUUID();
  const content = { canonicalId: "why-this-company", shortText, longText };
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
  await setClock(new Date(clock.getTime() + UNDO_WINDOW_MS + 60_000));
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

describe("requestGenericPackageApproval", () => {
  it("files a package whose every value is Paul's stored one, with generic facts and no form seen before", async () => {
    await scoreJob(91);
    const why: MappedField = {
      locator: "why",
      key: { source: "answer", code: "why-this-company" },
      optionIndex: null,
      value: "I want to build at Example Corp.",
    };
    await bankAnswer("I want to build at {company}.");
    expect(await storedFacts(genericPkg([NAME, AUTHORIZED, why, CV]))).toEqual({
      fit: 91,
      adapter: "generic",
      formSeenBefore: false,
      answers: [
        { source: "new", freeTextWords: 1 },
        { source: "new", freeTextWords: 0 },
        { source: "new", freeTextWords: 7 },
        { source: "new", freeTextWords: 0 },
        { source: "new", freeTextWords: 1 },
      ],
      // Every value is Paul's own, but the Gate's own reading of "Why this company?" doesn't reach
      // the banked question's reuse bar, so nobody would have reviewed it (ADR-0050): not sent unseen.
      profileOnly: false,
      // A company's own career site: never one the built-in rule sends on (NS-552).
      site: null,
    });
  });

  it("keeps the generic company's wording alias out of the profile-only rule", async () => {
    await scoreJob(91);
    await bankAnswer("I want to build at {company}.");
    const fields: MappedField[] = [
      NAME,
      AUTHORIZED,
      {
        locator: "why",
        key: { source: "answer", code: "why-this-company" },
        optionIndex: null,
        value: "I want to build at Example Corp.",
      },
      CV,
    ];
    const page = {
      ...PAGE,
      fields: PAGE.fields.map((f) =>
        f.locator === "why" ? { ...f, label: "Why our company?" } : f,
      ),
    };
    expect(await storedFacts(genericPkg(fields, { firstPage: { page, fields } }))).toMatchObject({
      fit: 91,
      profileOnly: false,
    });
  });

  it("reads what it checks the package against inside its filing transaction (NS-423)", async () => {
    await scoreJob(91);
    // Only `transaction` is reachable: a read on the database outside the filing transaction
    // throws, so a stored value a rule acts on can't be one read before the request was filed.
    const outsideReads: string[] = [];
    const onlyInTransaction = new Proxy(db, {
      get(target, prop, receiver) {
        if (prop === "transaction") return target.transaction.bind(target);
        const value = Reflect.get(target, prop, receiver);
        if (typeof value !== "function") return value;
        return () => {
          outsideReads.push(String(prop));
          throw new Error("read outside the filing transaction");
        };
      },
    });
    const filed = await requestGenericPackageApproval(onlyInTransaction, {
      candidateId,
      package: genericPkg([NAME, AUTHORIZED, CV]),
      actor: "system",
      idempotencyKey: randomUUID(),
    });
    expect([filed.ok, outsideReads]).toEqual([true, []]);
  });

  it("waits for Paul under a policy that would approve a known package (ADR-0034 item 9)", async () => {
    // Paul's own rule alone: the built-in profile rule (ADR-0050) has its own tests below.
    await pauseProfileRule();
    await scoreJob(95);
    const set = await setApprovalPolicies(db, {
      candidateId,
      rules: [
        {
          name: "anything",
          kind: "application_package",
          minFit: 0,
          allowHighConfidenceAnswers: true,
          maxFreeTextWords: 1000,
        },
      ],
    });
    expect(set.ok).toBe(true);
    // The rule's own conditions pass (fit, text length); what holds it are the facts the Gate
    // derived for a generic package: no known adapter, no form seen before, no reuse.
    const filed = await request(genericPkg());
    expect(filed.ok ? filed.value.outcome : filed.error).toEqual({
      auto: false,
      why: [{ rule: "anything", failed: ["adapter", "form_seen_before", "answers_reused"] }],
    });
  });

  it("stores the package behind its request, hashed as the request pins it", async () => {
    const p = genericPkg();
    const filed = await request(p);
    if (!filed.ok) throw new Error(filed.error.kind);
    const rows = await db
      .select({
        requestId: genericApplicationPackage.requestId,
        sha: genericApplicationPackage.contentSha256,
        pkg: genericApplicationPackage.package,
      })
      .from(genericApplicationPackage);
    expect(rows).toEqual([
      { requestId: filed.value.requestId, sha: genericPackageSha256(p), pkg: p },
    ]);
  });

  it("stores one package when the same filing is replayed", async () => {
    const p = genericPkg();
    const key = randomUUID();
    const first = await request(p, key);
    const second = await request(p, key);
    const rows = await db.select().from(genericApplicationPackage);
    expect([first.ok && first.value.requestId, rows.length]).toEqual([
      second.ok && second.value.requestId,
      1,
    ]);
  });

  it("hands the submission reader the approved generic package, checked against its hash and application (slice 8c)", async () => {
    const p = genericPkg();
    const filed = await request(p);
    if (!filed.ok) throw new Error(filed.error.kind);
    const decided = await decideApprovals(db, {
      candidateId,
      requestIds: [filed.value.requestId],
      decision: "approve",
    });
    const decision = decided.ok ? decided.value[0]?.result : undefined;
    if (!decision?.ok) throw new Error("not approved");
    const read = (named: { applicationId: string; contentSha256: string }) =>
      readDecisionPackage(db, candidateId, { decisionId: decision.value.decisionId, ...named });
    expect([
      await read({ applicationId, contentSha256: genericPackageSha256(p) }),
      await read({ applicationId, contentSha256: "c".repeat(64) }),
      await read({ applicationId: randomUUID(), contentSha256: genericPackageSha256(p) }),
    ]).toEqual([
      { ok: true, value: p },
      { ok: false, error: { kind: "Mismatch" } },
      { ok: false, error: { kind: "Mismatch" } },
    ]);
  });

  it("is a package the Queue can show since NS-336, so the Queue's guard no longer names it (missing-packages.test.ts has the rest)", async () => {
    const filed = await request(genericPkg());
    if (!filed.ok) throw new Error(filed.error.kind);
    const other = CandidateId.parse((await seedApplication(db, "queued")).candidateId);
    expect([
      await missingPackages(db, candidateId, [filed.value.requestId]),
      // Another candidate's server finds nothing of it, missing or not.
      await missingPackages(db, other, [filed.value.requestId]),
    ]).toEqual([[], []]);
  });

  it("is approved by Paul through the Gate once the Queue's guard lets it through", async () => {
    const filed = await request(genericPkg());
    if (!filed.ok) throw new Error(filed.error.kind);
    const decided = await decideApprovals(db, {
      candidateId,
      requestIds: [filed.value.requestId],
      decision: "approve",
    });
    const result = decided.ok ? decided.value[0]?.result : undefined;
    expect(result?.ok).toBe(true);
  });

  it("refuses an apply URL on a host none of the job's sources is on", async () => {
    expect(
      await refusal(
        genericPkg(undefined, {
          applyUrl: "https://elsewhere.example.net/apply",
          // The form posts to that same host, so only the source check refuses it.
          firstPage: { page: { ...PAGE, actionHost: "elsewhere.example.net" }, fields: [NAME, CV] },
        }),
      ),
    ).toEqual({
      kind: "InvalidRequest",
      fields: ["package.applyUrl"],
    });
  });

  it("refuses other contact details and another resume file", async () => {
    const results = [
      await refusal(genericPkg(undefined, { contact: { ...CONTACT, email: "other@example.com" } })),
      await refusal(
        genericPkg(undefined, { resume: { fileName: "r.pdf", sha256: "b".repeat(64) } }),
      ),
    ];
    expect(results).toEqual([
      { kind: "InvalidRequest", fields: ["package.contact"] },
      { kind: "InvalidRequest", fields: ["package.resume"] },
    ]);
  });

  it("accepts the stored address tagged with the application's own tag, as a value too", async () => {
    await assignTag(db, { candidateId, target: { applicationId }, newTag: () => "k3q2m7" });
    const email = "test+ns-k3q2m7@example.com";
    const filed = await request(
      genericPkg(undefined, {
        contact: { ...CONTACT, email },
        laterPageValues: [{ key: { source: "contact", field: "email" }, value: email, maxUses: 1 }],
      }),
    );
    expect(filed.ok).toBe(true);
  });

  it("refuses a contact value that isn't the package's checked contact, by its position only", async () => {
    expect(await refusal(genericPkg([{ ...NAME, value: "Someone" }, AUTHORIZED, CV]))).toEqual({
      kind: "InvalidRequest",
      fields: ["package.firstPage.fields.0"],
    });
  });

  it("refuses a phone key when Paul stored no phone", async () => {
    const phone = {
      key: { source: "contact" as const, field: "phone" as const },
      value: "",
      maxUses: 1,
    };
    expect(await refusal(genericPkg(undefined, { laterPageValues: [phone] }))).toEqual({
      kind: "InvalidRequest",
      fields: ["package.laterPageValues.0"],
    });
  });

  it("refuses a setting value Paul didn't store, one with no setting and one keyed wrongly", async () => {
    const no: MappedField = { ...AUTHORIZED, optionIndex: 1, value: "No" };
    const otherCountry: MappedField = {
      ...AUTHORIZED,
      key: { source: "setting", field: "work_authorization", qualifier: "Canada" },
    };
    const unkeyed: MappedField = {
      ...AUTHORIZED,
      key: { source: "setting", field: "work_authorization", qualifier: null },
    };
    const results = [
      await refusal(genericPkg([NAME, no, CV])),
      await refusal(genericPkg([NAME, otherCountry, CV])),
      await refusal(genericPkg([NAME, unkeyed, CV])),
    ];
    expect(results).toEqual(
      Array(3).fill({ kind: "InvalidRequest", fields: ["package.firstPage.fields.1"] }),
    );
  });

  it("matches a setting's qualifier whatever its case", async () => {
    const lower: MappedField = {
      ...AUTHORIZED,
      key: { source: "setting", field: "work_authorization", qualifier: "united states" },
    };
    expect(await refusal(genericPkg([NAME, lower, CV]))).toBe("filed");
  });

  // ADR-0047: a Yes setting may fill the one option that starts with Yes, the rule's own pick.
  const pageWith = (options: string[]): GenericFormPage => ({
    ...PAGE,
    fields: PAGE.fields.map((f) => (f.locator === "authorized" ? { ...f, options } : f)),
  });
  const startsYes = (options: string[], optionIndex: number): GenericApplicationPackage => {
    const value = options[optionIndex] ?? "";
    return genericPkg([NAME, { ...AUTHORIZED, optionIndex, value }, CV], {
      firstPage: {
        page: pageWith(options),
        fields: [NAME, { ...AUTHORIZED, optionIndex, value }, CV],
      },
    });
  };

  it("checks the location and hybrid setting again for an in-person Yes", async () => {
    await scoreJob(80);
    const pkg = startsYes(["Yes", "No"], 0);
    const question = pkg.firstPage.page.fields.find((f) => f.locator === "authorized");
    const answer = pkg.firstPage.fields.find((f) => f.locator === "authorized");
    if (!question || !answer) throw Error("missing field");
    question.label = "Are you able to work in-person out of our NYC SoHo office?";
    answer.key = { source: "setting", field: "work_arrangement", qualifier: null };
    await setProfileSetting(db, { candidateId, field: "work_arrangement", value: "hybrid" });
    const derive = () => deriveGenericPackage(db, candidateId, pkg, {});
    expect((await derive()).ok).toBe(false);
    await setProfileSetting(db, {
      candidateId,
      field: "current_location",
      value: "Brooklyn, NY, USA",
    });
    const allowed = await derive();
    expect(allowed.ok && allowed.value.facts.profileOnly).toBe(true);
    await setProfileSetting(db, { candidateId, field: "work_arrangement", value: "remote" });
    expect((await derive()).ok).toBe(false);
  });

  it("files a Yes setting in the one option that starts with Yes (ADR-0047)", async () => {
    expect(await refusal(startsYes(["Yes, I am authorized", "No"], 0))).toBe("filed");
  });

  it("refuses a Yes setting in an option the rule doesn't pick, by its position only (ADR-0047)", async () => {
    const results = [
      await refusal(startsYes(["Yes, but I will require sponsorship", "No"], 0)),
      await refusal(startsYes(["Yes, as a citizen", "Yes, with a permit", "No"], 1)),
      await refusal(startsYes(["I said yes, I am authorized", "No"], 0)),
    ];
    expect(results).toEqual(
      Array(3).fill({ kind: "InvalidRequest", fields: ["package.firstPage.fields.1"] }),
    );
  });

  it("accepts a plain setting on the later-page list, with no tick from Paul (NS-162 slice 2)", async () => {
    await setProfileSetting(db, { candidateId, field: "willing_to_relocate", value: "yes" });
    const filed = await request(
      genericPkg(undefined, {
        laterPageValues: [
          {
            key: { source: "setting", field: "willing_to_relocate", qualifier: null },
            value: "Yes",
            maxUses: 1,
          },
        ],
      }),
    );
    expect(filed.ok).toBe(true);
  });

  it("refuses a later-page answer or sponsorship value until Paul can tick it (ADR-0034 item 6)", async () => {
    await bankAnswer("I want to build at {company}.");
    await setProfileSetting(db, { candidateId, field: "needs_sponsorship", value: "no" });
    const later = genericPkg(undefined, {
      laterPageValues: [
        {
          key: { source: "answer", code: "why-this-company" },
          value: "I want to build at Example Corp.",
          maxUses: 1,
        },
        {
          key: { source: "setting", field: "needs_sponsorship", qualifier: null },
          value: "No",
          maxUses: 1,
        },
      ],
    });
    expect(await refusal(later)).toEqual({
      kind: "InvalidRequest",
      fields: ["package.laterPageValues.0", "package.laterPageValues.1"],
    });
  });

  it("keeps a later page's setting value equal-only (ADR-0047)", async () => {
    const later = genericPkg(undefined, {
      laterPageValues: [
        { key: { source: "contact", field: "email" }, value: CONTACT.email, maxUses: 1 },
        {
          key: { source: "setting", field: "work_authorization", qualifier: "United States" },
          value: "Yes, I am authorized",
          maxUses: 1,
        },
      ],
    });
    expect(await refusal(later)).toEqual({
      kind: "InvalidRequest",
      fields: ["package.laterPageValues.1"],
    });
  });

  it("refuses an answer that isn't the newest banked text with the company filled in", async () => {
    await bankAnswer("I want to build at {company}.", "I want to build at {company}, for years.");
    const why = (value: string): MappedField => ({
      locator: "why",
      key: { source: "answer", code: "why-this-company" },
      optionIndex: null,
      value,
    });
    const results = [
      await refusal(genericPkg([why("I want to build at Example Corp, for years."), CV])),
      await refusal(genericPkg([why("I want to build at Example Corp, for ever."), CV])),
      await refusal(genericPkg([why("I want to build at {company}."), CV])),
    ];
    expect(results).toEqual([
      "filed",
      { kind: "InvalidRequest", fields: ["package.firstPage.fields.0"] },
      { kind: "InvalidRequest", fields: ["package.firstPage.fields.0"] },
    ]);
  });

  it("refuses a map that takes neither the resume nor Paul's name and email, so no newsletter box is filed", async () => {
    expect(await refusal(genericPkg([NAME, AUTHORIZED]))).toEqual({
      kind: "InvalidRequest",
      fields: ["package.firstPage.fields"],
    });
  });

  it("refuses an answer key with no banked answer", async () => {
    const why: MappedField = {
      locator: "why",
      key: { source: "answer", code: "why-this-company" },
      optionIndex: null,
      value: "Anything.",
    };
    expect(await refusal(genericPkg([why, CV]))).toEqual({
      kind: "InvalidRequest",
      fields: ["package.firstPage.fields.0"],
    });
  });

  it("refuses a file value that isn't the resume's own name", async () => {
    expect(await refusal(genericPkg([NAME, AUTHORIZED, { ...CV, value: "other.pdf" }]))).toEqual({
      kind: "InvalidRequest",
      fields: ["package.firstPage.fields.2"],
    });
  });

  it("refuses a map that doesn't fit its page, before reading anything", async () => {
    expect(await refusal(genericPkg([{ ...AUTHORIZED, optionIndex: 1 }]))).toEqual({
      kind: "InvalidRequest",
      fields: ["package.firstPage.fields"],
    });
  });

  it("refuses another candidate's application", async () => {
    expect(await refusal(genericPkg(undefined, { applicationId: randomUUID() }))).toEqual({
      kind: "InvalidRequest",
      fields: ["package.applicationId"],
    });
  });

  it("refuses a deterministic adapter's package shape", async () => {
    expect(await refusal({ ...genericPkg(), ats: "greenhouse" })).toEqual({
      kind: "InvalidRequest",
      fields: ["package.ats"],
    });
  });

  it("refuses a form that posts to another host than the apply URL's", async () => {
    const elsewhere = { ...PAGE, actionHost: "collect.example.net" };
    expect(
      await refusal(genericPkg(undefined, { firstPage: { page: elsewhere, fields: [NAME, CV] } })),
    ).toEqual({ kind: "InvalidRequest", fields: ["package.firstPage.page.actionHost"] });
  });

  it("refuses an apply URL on an IP address, localhost or a one-label host, even when a source names it", async () => {
    const hosts = ["127.0.0.1", "app.localhost", "intranet"];
    const results = [];
    for (const host of hosts) {
      await db.insert(jobSource).values({
        candidateId,
        jobId,
        url: `https://${host}/jobs/42`,
        method: "text",
        ats: null,
        atsPostingId: null,
      });
      results.push(
        await refusal(
          genericPkg([NAME], {
            applyUrl: `https://${host}/jobs/42/apply`,
            firstPage: { page: { ...PAGE, actionHost: host }, fields: [NAME, CV] },
          }),
        ),
      );
    }
    // A one-label host fails the page's own host rule first; the rest fail the Gate's.
    expect(results.map((r) => (typeof r !== "string" && "fields" in r ? r.fields : r))).toEqual([
      ["package.applyUrl"],
      ["package.applyUrl"],
      ["package.firstPage.page.actionHost"],
    ]);
  });

  it("refuses a host the job's ATS source is on, so a shared board host never takes a generic package", async () => {
    const host = "boards.greenhouse.io";
    await db.insert(jobSource).values({
      candidateId,
      jobId,
      url: `https://${host}/example/jobs/4012345`,
      method: "ats_api",
      ats: "greenhouse",
      atsPostingId: "4012345",
    });
    expect(
      await refusal(
        genericPkg([NAME], {
          applyUrl: `https://${host}/another-company/jobs/1`,
          firstPage: { page: { ...PAGE, actionHost: host }, fields: [NAME, CV] },
        }),
      ),
    ).toEqual({ kind: "InvalidRequest", fields: ["package.applyUrl"] });
  });

  it("refuses an apply URL with another port or credentials in it", async () => {
    // Credentials set through the URL API, so no address-shaped text sits in the source.
    const withUser = new URL("https://careers.example.com/apply");
    withUser.username = "ada";
    const results = [
      await refusal(genericPkg(undefined, { applyUrl: "https://careers.example.com:8443/apply" })),
      await refusal(genericPkg(undefined, { applyUrl: withUser.href })),
    ];
    expect(results.map((r) => (typeof r !== "string" && "fields" in r ? r.fields : r))).toEqual([
      ["package.applyUrl", "package.firstPage.page.actionHost"],
      ["package.applyUrl", "package.firstPage.page.actionHost"],
    ]);
  });

  it("refuses a setting on a field whose label asks the opposite, or has no label, but keeps contact details there", async () => {
    const negated = {
      ...PAGE,
      fields: PAGE.fields.map((f) =>
        f.locator === "authorized"
          ? { ...f, label: "Are you NOT authorized to work in the United States?" }
          : f.locator === "first_name"
            ? { ...f, label: null }
            : f,
      ),
    };
    const unlabelled = {
      ...PAGE,
      fields: PAGE.fields.map((f) => (f.locator === "authorized" ? { ...f, label: null } : f)),
    };
    const results = [
      await refusal(
        genericPkg(undefined, { firstPage: { page: negated, fields: [NAME, AUTHORIZED, CV] } }),
      ),
      await refusal(
        genericPkg(undefined, { firstPage: { page: unlabelled, fields: [AUTHORIZED, CV] } }),
      ),
    ];
    expect(results).toEqual([
      { kind: "InvalidRequest", fields: ["package.firstPage.fields.1"] },
      { kind: "InvalidRequest", fields: ["package.firstPage.fields.0"] },
    ]);
  });
});

describe("an Ashby posting and a full name (NS-401)", () => {
  const ID = "00000000-0000-4000-8000-00000000a5b1";
  const PAGE_URL = `https://jobs.ashbyhq.com/globex/${ID}/application`;
  const HOST = "jobs.ashbyhq.com";
  const FULL: MappedField = {
    locator: "first_name",
    key: { source: "contact", field: "fullName" },
    optionIndex: null,
    value: "Test Person",
  };
  const ashbySource = (org = "globex", id = ID) =>
    db.insert(jobSource).values({
      candidateId,
      jobId,
      url: `https://${HOST}/${org}/${id}`,
      method: "ats_api",
      ats: "ashby",
      atsPostingId: id,
    });
  const onAshby = (applyUrl: string, fields: MappedField[] = [NAME, CV]) =>
    genericPkg(undefined, {
      applyUrl,
      firstPage: { page: { ...PAGE, actionHost: HOST }, fields },
    });

  it("files a package at the job's own Ashby application page", async () => {
    await ashbySource();
    expect(await refusal(onAshby(PAGE_URL))).toBe("filed");
  });

  it("refuses another company's page on Ashby's shared host, and another posting's", async () => {
    await ashbySource();
    const other = "00000000-0000-4000-8000-00000000a5b2";
    expect([
      await refusal(onAshby(`https://${HOST}/initech/${ID}/application`)),
      await refusal(onAshby(`https://${HOST}/globex/${other}/application`)),
      await refusal(onAshby(`https://${HOST}/globex/${ID}`)),
    ]).toEqual([
      { kind: "InvalidRequest", fields: ["package.applyUrl"] },
      { kind: "InvalidRequest", fields: ["package.applyUrl"] },
      { kind: "InvalidRequest", fields: ["package.applyUrl"] },
    ]);
  });

  it("refuses even the first Ashby page when the job's Ashby sources name two companies", async () => {
    await ashbySource();
    await ashbySource("initech", "00000000-0000-4000-8000-00000000a5b3");
    expect(await refusal(onAshby(PAGE_URL))).toEqual({
      kind: "InvalidRequest",
      fields: ["package.applyUrl"],
    });
  });

  it("refuses a page on Ashby's host that a plain source names, as a feed item stores it", async () => {
    await db.insert(jobSource).values({
      candidateId,
      jobId,
      url: `https://${HOST}/globex/${ID}`,
      method: "jsonld",
      ats: null,
      atsPostingId: null,
    });
    expect(await refusal(onAshby(`https://${HOST}/globex/${ID}`))).toEqual({
      kind: "InvalidRequest",
      fields: ["package.applyUrl"],
    });
  });

  it("refuses an Ashby page for a job that also has another ATS's source", async () => {
    await ashbySource();
    await db.insert(jobSource).values({
      candidateId,
      jobId,
      url: "https://jobs.lever.co/globex/abc",
      method: "ats_api",
      ats: "lever",
      atsPostingId: "abc",
    });
    expect(await refusal(onAshby(PAGE_URL))).toEqual({
      kind: "InvalidRequest",
      fields: ["package.applyUrl"],
    });
  });

  it("fills a name box with Paul's stored first and last name joined, and nothing else", async () => {
    expect([
      await refusal(genericPkg([FULL, CV])),
      await refusal(genericPkg([{ ...FULL, value: "Someone Else" }, CV])),
    ]).toEqual(["filed", { kind: "InvalidRequest", fields: ["package.firstPage.fields.0"] }]);
  });
});

describe("branded Greenhouse postings", () => {
  it("cannot turn a company careers page into an unrelated Greenhouse application", async () => {
    await db.insert(jobSource).values({
      candidateId,
      jobId,
      url: "https://databricks.com/company/careers",
      method: "jsonld",
      ats: null,
      atsPostingId: null,
    });
    const pkg = genericPkg(undefined, {
      applyUrl: "https://databricks.com/company/careers/open-positions/job?gh_jid=4012345",
      firstPage: {
        page: { ...PAGE, actionHost: "databricks.com" },
        fields: [NAME, AUTHORIZED, CV],
      },
    });
    expect(await refusal(pkg)).toEqual({ kind: "InvalidRequest", fields: ["package.applyUrl"] });
  });

  it.each([
    "https://databricks.com/company/careers/open-positions/job?gh_jid=4012345",
    "https://job-boards.greenhouse.io/databricks/jobs/4012345",
    "https://www.databricks.com/company/careers/team/job-4012345?gh_jid=23",
    "https://www.mongodb.com/careers/jobs/4012345?gh_jid=23",
  ])("refuses a generic package for a saved link without an ATS tag at %s", async (url) => {
    await db.insert(jobSource).values({
      candidateId,
      jobId,
      url,
      method: "jsonld",
      ats: null,
      atsPostingId: null,
    });
    const direct = genericPkg(undefined, {
      applyUrl: url,
      firstPage: {
        page: { ...PAGE, actionHost: new URL(url).hostname },
        fields: [NAME, AUTHORIZED, CV],
      },
    });
    for (const pkg of [direct, genericPkg()]) {
      expect(await refusal(pkg)).toEqual({ kind: "InvalidRequest", fields: ["package.applyUrl"] });
    }
  });
});

describe("an Oracle site's package (NS-391 slice 4)", () => {
  const HOST = "acme.fa.us2.oraclecloud.com";
  const POSTING = `https://${HOST}/hcmUI/CandidateExperience/en/sites/CX_1/job/1001`;
  const oracleSource = (url = POSTING) =>
    db.insert(jobSource).values({
      candidateId,
      jobId,
      url,
      method: "jsonld",
      ats: null,
      atsPostingId: null,
    });
  const oraclePkg = (
    oracle = { tenantKey: "oracle:acme", signature: "Test Person" as string | null },
    applyUrl = POSTING,
  ) =>
    genericPkg(undefined, {
      applyUrl,
      firstPage: {
        page: oracleEmailPage(new URL(applyUrl).hostname),
        fields: [
          {
            locator: ORACLE_EMAIL_LOCATOR,
            key: { source: "contact", field: "email" },
            optionIndex: null,
            value: CONTACT.email,
          },
        ],
      },
      laterPageValues: [
        { key: { source: "contact", field: "firstName" }, value: "Test", maxUses: 1 },
        { key: { source: "contact", field: "lastName" }, value: "Person", maxUses: 1 },
        { key: { source: "file", file: "resume" }, value: "Test-Person-resume.pdf", maxUses: 1 },
      ],
      oracle,
    });

  it("files the email step and the sections' values at the job's own Oracle site", async () => {
    await oracleSource();
    expect(await refusal(oraclePkg())).toBe("filed");
  });

  it("binds the branded Amex posting to its exact Oracle tenant and job, pending approval", async () => {
    const source = "https://careers.americanexpress.com/en/sites/CX_1/job/1001";
    const target = POSTING.replace("acme.fa.", "egug.fa.");
    await oracleSource(source);
    const oracle = { tenantKey: "oracle:egug", signature: "Test Person" };
    const wrongUrl = { kind: "InvalidRequest", fields: ["package.applyUrl"] };
    expect(await refusal(oraclePkg())).toEqual(wrongUrl);
    expect(await refusal(oraclePkg(oracle, target.replace("1001", "1002")))).toEqual(wrongUrl);
    expect(
      await refusal(
        genericPkg(undefined, {
          applyUrl: source,
          firstPage: {
            page: { ...PAGE, actionHost: new URL(source).hostname },
            fields: [NAME, AUTHORIZED, CV],
          },
        }),
      ),
    ).toEqual(wrongUrl);
    const filed = await request(oraclePkg(oracle, target));
    expect(filed.ok ? filed.value.decision : filed.error).toBeNull();
  });

  it("checks the site and job on a regionless Oracle host even when the tenant matches", async () => {
    const target =
      "https://jpmc.fa.oraclecloud.com/hcmUI/CandidateExperience/en/sites/CX_1001/job/4001";
    const oracle = { tenantKey: "oracle:jpmc", signature: "Test Person" };
    await oracleSource(`${target}/?utm_source=example`);
    for (const url of [target.replace("CX_1001", "CX_2"), target.replace("4001", "4002")]) {
      expect(await refusal(oraclePkg(oracle, url))).toEqual({
        kind: "InvalidRequest",
        fields: ["package.applyUrl"],
      });
    }
    expect(await refusal(oraclePkg(oracle, target))).toBe("filed");
  });

  it("refuses both Oracle and generic packages for conflicting Oracle jobs", async () => {
    await oracleSource();
    await oracleSource(POSTING.replace("1001", "1002"));
    for (const pkg of [oraclePkg(), genericPkg()]) {
      expect(await refusal(pkg)).toEqual({ kind: "InvalidRequest", fields: ["package.applyUrl"] });
    }
  });

  it("keeps an Oracle package waiting for Paul with the built-in rule on, in the queue band (NS-416)", async () => {
    await oracleSource();
    await scoreJob(40);
    const derived = await deriveGenericPackage(db, candidateId, oraclePkg(), {});
    const filed = await request(oraclePkg());
    expect([
      derived.ok ? derived.value.facts.profileOnly : derived.error,
      filed.ok ? filed.value.decision : filed.error,
    ]).toEqual([false, null]);
  });

  it("gives the card its e-signature without a click (slice 4c)", async () => {
    await oracleSource();
    const filed = await request(oraclePkg());
    if (!filed.ok) throw new Error(filed.error.kind);
    const [site] = await genericPackageSites(db, candidateId, [filed.value.requestId]);
    expect(site?.oracle).toEqual({ signature: "Test Person" });
  });

  it("can be approved once its run fills the address boxes (slice 4c)", async () => {
    await oracleSource();
    const filed = await request(oraclePkg());
    if (!filed.ok) throw new Error(filed.error.kind);
    expect(await missingPackages(db, candidateId, [filed.value.requestId])).toEqual([]);
  });

  it("shows To approve the name its e-signature takes, and says it is Oracle's to the tick list", async () => {
    await oracleSource();
    const filed = await request(oraclePkg());
    if (!filed.ok) throw new Error(filed.error.kind);
    const view = await readGenericPackageView(db, candidateId, filed.value.requestId);
    const tick = await readGenericTickContext(db, candidateId, filed.value.requestId);
    expect([view?.oracle, tick?.oracle]).toEqual([{ signature: "Test Person" }, true]);
  });

  it("shows To approve the name its e-signature takes, and says it is Oracle's to the tick list", async () => {
    await oracleSource();
    const filed = await request(oraclePkg());
    if (!filed.ok) throw new Error(filed.error.kind);
    const view = await readGenericPackageView(db, candidateId, filed.value.requestId);
    const tick = await readGenericTickContext(db, candidateId, filed.value.requestId);
    expect([view?.oracle, tick?.oracle]).toEqual([{ signature: "Test Person" }, true]);
  });

  it("refuses a tenant the apply URL doesn't name", async () => {
    await oracleSource();
    expect(
      await refusal(oraclePkg({ tenantKey: "oracle:initech", signature: "Test Person" })),
    ).toEqual({
      kind: "InvalidRequest",
      fields: ["package.oracle.tenantKey"],
    });
  });

  it("refuses an e-signature that isn't Paul's stored name, or none where his name is whole", async () => {
    await oracleSource();
    expect([
      await refusal(oraclePkg({ tenantKey: "oracle:acme", signature: "Someone Else" })),
      await refusal(oraclePkg({ tenantKey: "oracle:acme", signature: null })),
    ]).toEqual([
      { kind: "InvalidRequest", fields: ["package.oracle.signature"] },
      { kind: "InvalidRequest", fields: ["package.oracle.signature"] },
    ]);
  });

  // Settings reach an Oracle package only by Paul's tick (NS-162 slice 3), which derives it again
  // with `ticked`; the Oracle rule still holds them to what its sections ask.
  const ticked = (p: unknown) =>
    deriveGenericPackage(db, candidateId, p, { ticked: true }).then((r) =>
      r.ok ? "filed" : r.error,
    );
  const withSetting = (
    field: "work_authorization" | "previously_employed" | "salary_expectation",
    qualifier: string | null,
    value: string,
  ) => {
    const p = oraclePkg();
    return {
      ...p,
      laterPageValues: [
        ...p.laterPageValues,
        { key: { source: "setting" as const, field, qualifier }, value, maxUses: 1 },
      ],
    };
  };

  it("takes a ticked setting the sections ask, Paul's stored value", async () => {
    await oracleSource();
    expect(await ticked(withSetting("work_authorization", "United States", "yes"))).toBe("filed");
  });

  it("refuses a ticked setting that isn't Paul's stored value", async () => {
    await oracleSource();
    expect(await ticked(withSetting("work_authorization", "United States", "no"))).toEqual({
      kind: "InvalidRequest",
      fields: ["package.laterPageValues.3"],
    });
  });

  it("refuses another company's 'worked here before', and a setting the sections don't ask", async () => {
    await oracleSource();
    await setProfileSetting(db, {
      candidateId,
      field: "previously_employed",
      qualifier: "Initech",
      value: "yes",
    });
    await setProfileSetting(db, { candidateId, field: "salary_expectation", value: "150000" });
    expect([
      await ticked(withSetting("previously_employed", "Initech", "yes")),
      await ticked(withSetting("salary_expectation", null, "150000")),
    ]).toEqual([
      { kind: "InvalidRequest", fields: ["package.laterPageValues.3"] },
      { kind: "InvalidRequest", fields: ["package.firstPage.fields"] },
    ]);
  });

  it("refuses a setting the producer listed without Paul's tick", async () => {
    await oracleSource();
    expect(await refusal(withSetting("work_authorization", "United States", "yes"))).toEqual({
      kind: "InvalidRequest",
      fields: ["package.laterPageValues.3"],
    });
  });

  // Paul's address (synthetic), stored once for the address tests (NS-391 slice 4b).
  const storeAddress = () =>
    setAddress(db, {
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
    });
  const withAddress = (field: "city" | "county", value: string) => {
    const p = oraclePkg();
    return {
      ...p,
      laterPageValues: [
        ...p.laterPageValues,
        { key: { source: "address" as const, field }, value, maxUses: 1 },
      ],
    };
  };

  it("takes a part of Paul's stored address, with no tick", async () => {
    await oracleSource();
    await storeAddress();
    expect(await refusal(withAddress("city", "Springfield"))).toBe("filed");
  });

  it("names an address part in To approve's view, never its value", async () => {
    await oracleSource();
    await storeAddress();
    const filed = await request(withAddress("city", "Springfield"));
    if (!filed.ok) throw new Error(filed.error.kind);
    const view = await readGenericPackageView(db, candidateId, filed.value.requestId);
    expect([view?.laterPages.at(-1), JSON.stringify(view).includes("Springfield")]).toEqual([
      { fill: { from: "address", field: "city" }, maxUses: 1 },
      false,
    ]);
  });

  it("refuses an address part that isn't Paul's stored one, or one he gave none for", async () => {
    await oracleSource();
    await storeAddress();
    expect([
      await refusal(withAddress("city", "Shelbyville")),
      await refusal(withAddress("county", "Kings")),
    ]).toEqual([
      { kind: "InvalidRequest", fields: ["package.laterPageValues.3"] },
      { kind: "InvalidRequest", fields: ["package.laterPageValues.3"] },
    ]);
  });

  it("refuses an address part on a package for any other site", async () => {
    await storeAddress();
    const p = genericPkg();
    expect(
      await refusal({
        ...p,
        laterPageValues: [
          ...p.laterPageValues,
          { key: { source: "address", field: "city" }, value: "Springfield", maxUses: 1 },
        ],
      }),
    ).toEqual({ kind: "InvalidRequest", fields: ["package.laterPageValues.1"] });
  });

  it("refuses a package for an Oracle site that leaves the Oracle part off", async () => {
    await oracleSource();
    const p = genericPkg(undefined, {
      applyUrl: POSTING,
      firstPage: { page: { ...PAGE, actionHost: HOST }, fields: [NAME, AUTHORIZED, CV] },
    });
    expect(await refusal(p)).toEqual({ kind: "InvalidRequest", fields: ["package.oracle"] });
  });

  it("waits for Paul under a policy that would approve anything (Paul's decision 4 on #817)", async () => {
    await oracleSource();
    await scoreJob(95);
    await setApprovalPolicies(db, {
      candidateId,
      rules: [
        {
          name: "anything",
          kind: "application_package",
          minFit: 0,
          allowHighConfidenceAnswers: true,
          maxFreeTextWords: 1000,
        },
      ],
    });
    const filed = await request(oraclePkg());
    expect(filed.ok ? filed.value.outcome : filed.error).toEqual({
      auto: false,
      why: [{ rule: "anything", failed: ["adapter", "form_seen_before", "answers_reused"] }],
    });
  });
});

describe("the account part (ADR-0039 item 1, NS-322 slice 2b)", () => {
  const TENANT = {
    tenantKey: "workday:globex",
    // The apply URL's own host: an account is only ever the job's own site's.
    tenantUrl: "https://careers.example.com/login",
    accountEmail: "test+ns-abc123@example.com",
  };
  const account = (mode: "create" | "sign_in", over: Record<string, unknown> = {}) => ({
    tenantKey: TENANT.tenantKey,
    mode,
    email: TENANT.accountEmail,
    noticeSha256: null,
    ...over,
  });
  const withAccount = (a: unknown) =>
    genericPkg([NAME, AUTHORIZED, CV], { account: a } as Partial<GenericApplicationPackage>);
  const register = () => registerTenant(db, { candidateId, ...TENANT });
  const makeActive = async () => {
    await register();
    await beginAccountCreation(db, {
      candidateId,
      tenantKey: TENANT.tenantKey,
      actor: "agent:apply",
    });
    await moveAccount(db, {
      candidateId,
      tenantKey: TENANT.tenantKey,
      from: "creating",
      to: "active",
      reason: "created",
      actor: "agent:apply",
    });
  };

  it("files a package that creates an account on a tenant with none, and says so in its facts", async () => {
    await register();
    expect((await storedFacts(withAccount(account("create"))))?.newAccount).toBe(true);
  });

  it("lets a package with an account step be approved, now that the Queue words it (ADR-0039)", async () => {
    await register();
    const filed = await request(withAccount(account("create")));
    if (!filed.ok) throw new Error(filed.error.kind);
    expect(await missingPackages(db, candidateId, [filed.value.requestId])).toEqual([]);
    expect(await genericPackageSites(db, candidateId, [filed.value.requestId])).toEqual([
      {
        requestId: filed.value.requestId,
        host: "careers.example.com",
        account: "create",
        oracle: null,
      },
    ]);
  });

  it("keeps a package with an account step waiting with the built-in rule on, in the queue band (NS-416)", async () => {
    await register();
    await scoreJob(40);
    const filed = await request(withAccount(account("create")));
    expect(filed.ok ? filed.value.decision : filed.error).toBeNull();
  });

  it("keeps a package that signs in waiting too, with the built-in rule on (NS-416)", async () => {
    await makeActive();
    await scoreJob(40);
    const filed = await request(withAccount(account("sign_in")));
    expect(filed.ok ? filed.value.decision : filed.error).toBeNull();
  });

  it("files a package that signs in to an active tenant, with no new account", async () => {
    await makeActive();
    expect((await storedFacts(withAccount(account("sign_in"))))?.newAccount).toBe(false);
  });

  it("keeps creating for a tenant a crashed run left at creating, never signing in", async () => {
    await register();
    await beginAccountCreation(db, {
      candidateId,
      tenantKey: TENANT.tenantKey,
      actor: "agent:apply",
    });
    expect([
      await refusal(withAccount(account("sign_in"))),
      (await storedFacts(withAccount(account("create"))))?.newAccount,
    ]).toEqual([{ kind: "InvalidRequest", fields: ["package.account.mode"] }, true]);
  });

  it("refuses a producer's mode that isn't the one the stored status gives", async () => {
    await makeActive();
    expect(await refusal(withAccount(account("create")))).toEqual({
      kind: "InvalidRequest",
      fields: ["package.account.mode"],
    });
  });

  it("refuses an unregistered tenant and another address, by field only", async () => {
    const unregistered = await refusal(withAccount(account("create")));
    await register();
    const other = await refusal(
      withAccount(account("create", { email: "test+ns-zzz999@example.com" })),
    );
    expect([unregistered, other]).toEqual([
      { kind: "InvalidRequest", fields: ["package.account.tenantKey"] },
      { kind: "InvalidRequest", fields: ["package.account.email"] },
    ]);
  });

  it("refuses a tenant where Paul has his own account, so nothing files there", async () => {
    await markAccountPaulOwned(db, { candidateId, ...TENANT });
    expect([
      await refusal(withAccount(account("create"))),
      (await db.select().from(approvalRequest)).length,
    ]).toEqual([{ kind: "InvalidRequest", fields: ["package.account"] }, 0]);
  });

  it("refuses another employer's tenant, on a host the apply URL isn't on", async () => {
    await registerTenant(db, {
      candidateId,
      ...TENANT,
      tenantUrl: "https://initech.wd5.example.com/login",
    });
    expect(await refusal(withAccount(account("create")))).toEqual({
      kind: "InvalidRequest",
      fields: ["package.account.tenantKey"],
    });
  });

  it("refuses Paul's own account even after he moved it on to active", async () => {
    await markAccountPaulOwned(db, { candidateId, ...TENANT });
    await moveAccount(db, {
      candidateId,
      tenantKey: TENANT.tenantKey,
      from: "needs_human",
      to: "active",
      reason: "paul_finished",
      actor: "user",
    });
    expect(await refusal(withAccount(account("sign_in")))).toEqual({
      kind: "InvalidRequest",
      fields: ["package.account"],
    });
  });

  it("keeps creating for a tenant a crashed run left at verifying", async () => {
    await register();
    await beginAccountCreation(db, {
      candidateId,
      tenantKey: TENANT.tenantKey,
      actor: "agent:apply",
    });
    await moveAccount(db, {
      candidateId,
      tenantKey: TENANT.tenantKey,
      from: "creating",
      to: "verifying",
      reason: "email_sent",
      actor: "agent:apply",
    });
    expect((await storedFacts(withAccount(account("create"))))?.newAccount).toBe(true);
  });

  it("refuses a locked tenant, whichever mode the package names", async () => {
    await makeActive();
    await moveAccount(db, {
      candidateId,
      tenantKey: TENANT.tenantKey,
      from: "active",
      to: "locked",
      reason: "locked",
      actor: "agent:apply",
    });
    expect([
      await refusal(withAccount(account("sign_in"))),
      await refusal(withAccount(account("create"))),
    ]).toEqual([
      { kind: "InvalidRequest", fields: ["package.account"] },
      { kind: "InvalidRequest", fields: ["package.account"] },
    ]);
  });

  it("refuses a pinned notice on a package that only signs in, under any policy", async () => {
    await setConsentPolicy(db, { candidateId, policy: "ask_per_tenant" });
    await makeActive();
    expect(
      await refusal(withAccount(account("sign_in", { noticeSha256: "a".repeat(64) }))),
    ).toEqual({ kind: "InvalidRequest", fields: ["package.account.noticeSha256"] });
  });

  it("refuses a pinned notice under the auto consent policy, which pins none", async () => {
    await register();
    expect(await refusal(withAccount(account("create", { noticeSha256: "a".repeat(64) })))).toEqual(
      { kind: "InvalidRequest", fields: ["package.account.noticeSha256"] },
    );
  });

  it("under ask_per_tenant creates no account yet, and still signs in", async () => {
    await setConsentPolicy(db, { candidateId, policy: "ask_per_tenant" });
    await register();
    const create = await refusal(withAccount(account("create")));
    await beginAccountCreation(db, {
      candidateId,
      tenantKey: TENANT.tenantKey,
      actor: "agent:apply",
    });
    await moveAccount(db, {
      candidateId,
      tenantKey: TENANT.tenantKey,
      from: "creating",
      to: "active",
      reason: "created",
      actor: "agent:apply",
    });
    expect([create, (await storedFacts(withAccount(account("sign_in"))))?.newAccount]).toEqual([
      { kind: "InvalidRequest", fields: ["package.account"] },
      false,
    ]);
  });

  it("leaves a package with no account part's facts as they were", async () => {
    expect(await storedFacts(genericPkg())).not.toHaveProperty("newAccount");
  });

  it("checks tenant keys by the same pattern as the registry", () => {
    expect(PACKAGE_TENANT_KEY_PATTERN).toBe(TENANT_KEY_PATTERN);
  });
});

describe("a generic round Paul turned down", () => {
  it("keeps a later deterministic round of the same application waiting for him (NS-293)", async () => {
    // Paused while the generic round is filed, so Paul has a waiting round to turn down; back on
    // for the next round, which the profile rule (ADR-0050) must not send either.
    await pauseProfileRule();
    const fx = await packageFixture(db, candidateId, { now: clock });
    const inputs = await readPackageInputs(db, candidateId, fx.applicationId);
    // The same job also has a plain career page, where a generic round can be filed.
    const host = "careers.example.org";
    await db.insert(jobSource).values({
      candidateId,
      jobId: fx.jobId,
      url: `https://${host}/jobs/4012345`,
      method: "jsonld",
      ats: null,
      atsPostingId: null,
    });
    const generic = await request(
      genericPkg([CV], {
        applicationId: fx.applicationId,
        applyUrl: `https://${host}/jobs/4012345/apply`,
        resume: { fileName: "Test-Person-resume.pdf", sha256: inputs?.resume?.pdfSha256 ?? "" },
        firstPage: { page: { ...PAGE, actionHost: host }, fields: [CV] },
        laterPageValues: [],
      }),
    );
    if (!generic.ok) throw new Error(generic.error.kind);
    const rejected = await decideApprovals(db, {
      candidateId,
      requestIds: [generic.value.requestId],
      decision: "reject",
      reason: "Not this one",
    });
    if (!rejected.ok) throw new Error(rejected.error.kind);
    await pauseProfileRule(true);
    await setApprovalPolicies(db, {
      candidateId,
      rules: [
        {
          name: "strong fit",
          kind: "application_package",
          minFit: 85,
          allowHighConfidenceAnswers: false,
          maxFreeTextWords: 100,
        },
      ],
    });
    const next = await fx.file({ packageId: randomUUID() });
    if (!next.ok) throw new Error(next.error.kind);
    expect([next.value.outcome, next.value.decision]).toEqual([
      { auto: false, why: "declined_before" },
      null,
    ]);
  });
});

describe("readGenericPackageView (NS-336)", () => {
  it("gives each mapped field's label and what fills it in page order, never Paul's contact values", async () => {
    const filed = await request(genericPkg([CV, AUTHORIZED, NAME]));
    if (!filed.ok) throw new Error(filed.error.kind);
    expect(await readGenericPackageView(db, candidateId, filed.value.requestId)).toEqual({
      host: "careers.example.com",
      account: null,
      fields: [
        { label: "First name", required: true, fill: { from: "contact", field: "firstName" } },
        {
          label: "Are you authorized to work in the United States?",
          required: true,
          fill: { from: "value", value: "Yes" },
        },
        { label: "Resume", required: true, fill: { from: "resume" } },
      ],
      laterPages: [{ fill: { from: "contact", field: "email" }, maxUses: 1 }],
      oracle: null,
    });
  });

  it("gives the site by its host only, never the apply URL's path, a locator or a contact value", async () => {
    const filed = await request(genericPkg());
    if (!filed.ok) throw new Error(filed.error.kind);
    const shown = JSON.stringify(
      await readGenericPackageView(db, candidateId, filed.value.requestId),
    );
    for (const hidden of ["/jobs/42", "first_name", "test@example.com", "Test-Person"]) {
      expect(shown).not.toContain(hidden);
    }
  });

  it("finds nothing for a deterministic package, another candidate or a non-uuid id", async () => {
    const filed = await request(genericPkg());
    if (!filed.ok) throw new Error(filed.error.kind);
    const other = CandidateId.parse((await seedApplication(db, "queued")).candidateId);
    const fixture = await packageFixture(db, candidateId);
    const deterministic = await fixture.file();
    if (!deterministic.ok) throw new Error(deterministic.error.kind);
    expect([
      await readGenericPackageView(db, other, filed.value.requestId),
      await readGenericPackageView(db, candidateId, deterministic.value.requestId),
      await readGenericPackageView(db, candidateId, "not-a-uuid"),
    ]).toEqual([null, null, null]);
  });

  it("names the generic requests among a batch, so the Queue approves each only on its own", async () => {
    const filed = await request(genericPkg());
    if (!filed.ok) throw new Error(filed.error.kind);
    const fixture = await packageFixture(db, candidateId);
    const deterministic = await fixture.file();
    if (!deterministic.ok) throw new Error(deterministic.error.kind);
    const other = CandidateId.parse((await seedApplication(db, "queued")).candidateId);
    const ids = [filed.value.requestId, deterministic.value.requestId, "not-a-uuid"];
    expect([
      await genericPackageRequests(db, candidateId, ids),
      await genericPackageRequests(db, other, ids),
      await genericPackageRequests(db, candidateId, []),
    ]).toEqual([[filed.value.requestId], [], []]);
  });

  it("gives each generic request's site and account step for the card, host only", async () => {
    const filed = await request(genericPkg());
    if (!filed.ok) throw new Error(filed.error.kind);
    expect(await genericPackageSites(db, candidateId, [filed.value.requestId])).toEqual([
      {
        requestId: filed.value.requestId,
        host: "careers.example.com",
        account: null,
        oracle: null,
      },
    ]);
  });

  it("gives a null host for a stored package whose site can't be shown, without failing the rest", async () => {
    const odd = await request(genericPkg());
    const fine = await request(genericPkg());
    if (!odd.ok || !fine.ok) throw new Error("not filed");
    // A stored package the Queue can't show (here, one edited by hand into an unreadable shape).
    await db.execute(sql`alter table generic_application_package disable trigger user`);
    try {
      await db
        .update(genericApplicationPackage)
        .set({
          package: sql`jsonb_set(package, '{applyUrl}', '"https://apply_now.example.com/x"')`,
        })
        .where(eq(genericApplicationPackage.requestId, odd.value.requestId));
    } finally {
      await db.execute(sql`alter table generic_application_package enable trigger user`);
    }
    const sites = await genericPackageSites(db, candidateId, [
      odd.value.requestId,
      fine.value.requestId,
    ]);
    expect(sites.find((x) => x.requestId === odd.value.requestId)?.host).toBeNull();
    expect(sites.find((x) => x.requestId === fine.value.requestId)?.host).toBe(
      "careers.example.com",
    );
  });

  it("lets the Queue's resume preview read a generic package's resume", async () => {
    const filed = await request(genericPkg());
    if (!filed.ok) throw new Error(filed.error.kind);
    const read = await readPackageResume(db, candidateId, filed.value.requestId);
    expect(new TextDecoder().decode(read?.pdf ?? new Uint8Array())).toBe("%PDF-1.7 synthetic");
    expect(read?.resume).toEqual({});
  });
});

describe("tickGenericLaterValues (NS-162 slice 3, ADR-0034 item 6)", () => {
  const SPONSORSHIP = {
    key: { source: "setting" as const, field: "needs_sponsorship" as const, qualifier: null },
    value: "No",
    maxUses: 1,
  };
  const filed = async () => {
    await setProfileSetting(db, { candidateId, field: "needs_sponsorship", value: "no" });
    const result = await request(genericPkg());
    if (!result.ok) throw new Error(result.error.kind);
    return result.value.requestId;
  };

  it("files Paul's ticked value as an edit of the waiting request, stored behind the new one", async () => {
    const requestId = await filed();
    const ticked = await tickGenericLaterValues(db, {
      candidateId,
      requestId,
      values: [SPONSORSHIP],
    });
    if (!ticked.ok) throw new Error(ticked.error.kind);
    const pending = await listPendingApprovals(db, candidateId);
    const [row] = await db
      .select({ package: genericApplicationPackage.package })
      .from(genericApplicationPackage)
      .where(eq(genericApplicationPackage.requestId, ticked.value.requestId));
    expect([
      ticked.value.previousRequestId,
      pending.map((p) => p.requestId),
      (row?.package as GenericApplicationPackage | undefined)?.laterPageValues.map((v) => v.key),
    ]).toEqual([
      requestId,
      [ticked.value.requestId],
      [{ source: "contact", field: "email" }, SPONSORSHIP.key],
    ]);
  });

  it("never counts Paul's tick as answers he edited in his results (NS-425)", async () => {
    const requestId = await filed();
    const ticked = await tickGenericLaterValues(db, {
      candidateId,
      requestId,
      values: [SPONSORSHIP],
    });
    if (!ticked.ok) throw new Error(ticked.error.kind);
    const variants = (await readApplicationHistories(db, candidateId)).map((h) => h.variant);
    expect(variants).toEqual(["tailored"]);
  });

  it("says the tick context's request waits until Paul's tick withdraws it", async () => {
    const requestId = await filed();
    const before = await readGenericTickContext(db, candidateId, requestId);
    await tickGenericLaterValues(db, { candidateId, requestId, values: [SPONSORSHIP] });
    const after = await readGenericTickContext(db, candidateId, requestId);
    expect([before?.pending, after?.pending]).toEqual([true, false]);
  });

  it("answers a repeat with the same edited request", async () => {
    const requestId = await filed();
    const first = await tickGenericLaterValues(db, {
      candidateId,
      requestId,
      values: [SPONSORSHIP],
    });
    const again = await tickGenericLaterValues(db, {
      candidateId,
      requestId,
      values: [SPONSORSHIP],
    });
    expect([again.ok && again.value.requestId, again.ok && again.value.replayed]).toEqual([
      first.ok && first.value.requestId,
      true,
    ]);
  });

  it("refuses a value that needs no tick, more than one use and a key already listed", async () => {
    const requestId = await filed();
    const result = await tickGenericLaterValues(db, {
      candidateId,
      requestId,
      values: [
        {
          key: { source: "setting", field: "notice_period", qualifier: null },
          value: "2 weeks",
          maxUses: 1,
        },
        { ...SPONSORSHIP, maxUses: 2 },
      ],
    });
    const listed = await tickGenericLaterValues(db, {
      candidateId,
      requestId,
      values: [
        SPONSORSHIP,
        {
          key: { source: "contact", field: "email" },
          value: CONTACT.email,
          maxUses: 1,
        },
      ],
    });
    expect([result, listed]).toEqual([
      { ok: false, error: { kind: "InvalidRequest", fields: ["values.0", "values.1"] } },
      { ok: false, error: { kind: "InvalidRequest", fields: ["values.1"] } },
    ]);
  });

  it("refuses a key ticked twice in one call, and one the edited request already lists", async () => {
    const requestId = await filed();
    const twice = await tickGenericLaterValues(db, {
      candidateId,
      requestId,
      values: [SPONSORSHIP, SPONSORSHIP],
    });
    const first = await tickGenericLaterValues(db, {
      candidateId,
      requestId,
      values: [SPONSORSHIP],
    });
    if (!first.ok) throw new Error(first.error.kind);
    const again = await tickGenericLaterValues(db, {
      candidateId,
      requestId: first.value.requestId,
      values: [SPONSORSHIP],
    });
    expect([twice, again]).toEqual([
      { ok: false, error: { kind: "InvalidRequest", fields: ["values.1"] } },
      { ok: false, error: { kind: "InvalidRequest", fields: ["values.0"] } },
    ]);
  });

  it("files a ticked banked answer, exactly its newest text with the company filled", async () => {
    const requestId = await filed();
    await bankAnswer("I want to build at {company}.");
    const why = {
      key: { source: "answer" as const, code: "why-this-company" as const },
      value: "I want to build at Example Corp.",
      maxUses: 1,
    };
    const ticked = await tickGenericLaterValues(db, { candidateId, requestId, values: [why] });
    if (!ticked.ok) throw new Error(ticked.error.kind);
    const [row] = await db
      .select({ package: genericApplicationPackage.package })
      .from(genericApplicationPackage)
      .where(eq(genericApplicationPackage.requestId, ticked.value.requestId));
    expect((row?.package as GenericApplicationPackage | undefined)?.laterPageValues.at(-1)).toEqual(
      why,
    );
  });

  it("refuses a ticked banked answer that isn't its banked text, by its place", async () => {
    const requestId = await filed();
    await bankAnswer("I want to build at {company}.");
    const result = await tickGenericLaterValues(db, {
      candidateId,
      requestId,
      values: [
        {
          key: { source: "answer", code: "why-this-company" },
          value: "I want to build at Example Corp, and more.",
          maxUses: 1,
        },
      ],
    });
    expect(result).toEqual({
      ok: false,
      error: { kind: "InvalidRequest", fields: ["package.laterPageValues.1"] },
    });
  });

  it("refuses a ticked value Paul's stored setting doesn't give, by its place", async () => {
    const requestId = await filed();
    const result = await tickGenericLaterValues(db, {
      candidateId,
      requestId,
      values: [{ ...SPONSORSHIP, value: "Yes" }],
    });
    expect(result).toEqual({
      ok: false,
      error: { kind: "InvalidRequest", fields: ["package.laterPageValues.1"] },
    });
  });

  it("finds nothing to tick behind another candidate's or an unknown request", async () => {
    const requestId = await filed();
    const other = CandidateId.parse(randomUUID());
    expect([
      await tickGenericLaterValues(db, { candidateId: other, requestId, values: [SPONSORSHIP] }),
      await tickGenericLaterValues(db, {
        candidateId,
        requestId: randomUUID(),
        values: [SPONSORSHIP],
      }),
    ]).toEqual([
      { ok: false, error: { kind: "NotFound" } },
      { ok: false, error: { kind: "NotFound" } },
    ]);
  });
});

describe("an answer to the field's own question (NS-374 item 10)", () => {
  const QUESTION = "Why this company?";
  const OWN: MappedField = {
    locator: "why",
    key: { source: "this_application" },
    optionIndex: null,
    value: "I want to build checkouts here.",
  };

  // Paul's approved answer to the "why" field's question, past its undo window.
  async function approveOwn(
    fieldName = "why",
    question = QUESTION,
    canonicalId = fieldAnswerId(fieldName, question),
    shortText = "I want to build checkouts here.",
  ): Promise<void> {
    const filed = await fileAnswerDraft(db, {
      candidateId,
      answerId: randomUUID(),
      applicationId,
      fieldName,
      canonicalId,
      kind: "this_application",
      question,
      shortText,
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
    await setClock(new Date(clock.getTime() + UNDO_WINDOW_MS + 60_000));
  }

  it("files the field with Paul's approved answer, as new text", async () => {
    await approveOwn();
    const facts = await storedFacts(genericPkg([NAME, AUTHORIZED, OWN, CV]));
    expect(facts?.answers[2]).toEqual({ source: "new", freeTextWords: 6 });
  });

  it("refuses any other text in the field", async () => {
    await approveOwn();
    expect(
      await refusal(genericPkg([NAME, AUTHORIZED, { ...OWN, value: "Something else." }, CV])),
    ).toEqual({ kind: "InvalidRequest", fields: ["package.firstPage.fields.2"] });
  });

  it("refuses a choice approval when the same question has become a text field", async () => {
    await approveOwn("why", QUESTION, genericChoiceAnswerId("why", QUESTION, [OWN.value]));
    expect(await refusal(genericPkg([NAME, AUTHORIZED, OWN, CV]))).toEqual({
      kind: "InvalidRequest",
      fields: ["package.firstPage.fields.2"],
    });
  });

  it("refuses an answer approved for another question or another field", async () => {
    await approveOwn("why", "Why this team?");
    await approveOwn("other", QUESTION);
    expect(await refusal(genericPkg([NAME, AUTHORIZED, OWN, CV]))).toEqual({
      kind: "InvalidRequest",
      fields: ["package.firstPage.fields.2"],
    });
  });

  it("refuses an answer still in its undo window", async () => {
    const filed = await fileAnswerDraft(db, {
      candidateId,
      answerId: randomUUID(),
      applicationId,
      fieldName: "why",
      canonicalId: fieldAnswerId("why", QUESTION),
      kind: "this_application",
      question: QUESTION,
      shortText: "I want to build checkouts here.",
      longText: null,
      confidence: 0,
      storyIds: [],
      atomIds: [],
    });
    if (!filed.ok) throw new Error(filed.error.kind);
    await decideApprovals(db, {
      candidateId,
      requestIds: [filed.value.requestId],
      decision: "approve",
    });
    expect(await refusal(genericPkg([NAME, AUTHORIZED, OWN, CV]))).toEqual({
      kind: "InvalidRequest",
      fields: ["package.firstPage.fields.2"],
    });
  });

  // A required acknowledgement box (NS-489): one checkbox Paul ticks by choosing its option.
  const ACK_QUESTION = "Stay Connected | Please add our address to your safe sender list.";
  const ACK_OPTION = "I understand that next steps will be sent via email.";
  const ackPage = (options: string[]): GenericFormPage => ({
    ...PAGE,
    fields: [
      ...PAGE.fields,
      {
        locator: "ack",
        kind: "checkbox_group",
        required: true,
        label: ACK_QUESTION,
        options,
        maxLength: null,
      },
    ],
  });
  const ACK: MappedField = {
    locator: "ack",
    key: { source: "this_application" },
    optionIndex: 0,
    value: ACK_OPTION,
  };

  it("ticks a single required box with Paul's chosen option, and never as profile-only (NS-489)", async () => {
    await approveOwn(
      "ack",
      ACK_QUESTION,
      genericChoiceAnswerId("ack", ACK_QUESTION, [ACK_OPTION]),
      ACK_OPTION,
    );
    const fields = [NAME, AUTHORIZED, ACK, CV];
    expect(
      await storedFacts(genericPkg(fields, { firstPage: { page: ackPage([ACK_OPTION]), fields } })),
    ).toMatchObject({ profileOnly: false });
  });

  it("refuses Paul's answer on a box in a group of several (NS-489)", async () => {
    const options = [ACK_OPTION, "Also send me marketing email."];
    await approveOwn(
      "ack",
      ACK_QUESTION,
      genericChoiceAnswerId("ack", ACK_QUESTION, options),
      ACK_OPTION,
    );
    const fields = [NAME, AUTHORIZED, ACK, CV];
    expect(
      await refusal(genericPkg(fields, { firstPage: { page: ackPage(options), fields } })),
      // The shared package check (own_answer_kind) refuses it before the Gate's own reading.
    ).toEqual({ kind: "InvalidRequest", fields: ["package.firstPage.fields"] });
  });

  it("ticks exactly the boxes Paul chose in a group of several, always with his review (NS-498)", async () => {
    const options = ["English", "French", "German"];
    const text = "English\nGerman";
    await approveOwn("ack", ACK_QUESTION, genericSelectionId("ack", ACK_QUESTION, options), text);
    const filed = (optionIndexes: number[], value: string, shown = options) => {
      const fields = [
        NAME,
        AUTHORIZED,
        { ...ACK, optionIndex: null, optionIndexes, value } satisfies MappedField,
        CV,
      ];
      return genericPkg(fields, { firstPage: { page: ackPage(shown), fields } });
    };
    const refused = { kind: "InvalidRequest", fields: ["package.firstPage.fields.2"] };
    // Another box added, one left out, and a list he never saw.
    expect(await refusal(filed([0, 1, 2], "English\nFrench\nGerman"))).toEqual(refused);
    expect(await refusal(filed([0], "English"))).toEqual(refused);
    expect(await refusal(filed([0, 2], text, [...options, "Polish"].with(1, "Dutch")))).toEqual(
      refused,
    );
    const done = await request(filed([0, 2], text));
    if (!done.ok) throw new Error(done.error.kind);
    const [row] = await db
      .select({ facts: approvalRequest.facts })
      .from(approvalRequest)
      .where(eq(approvalRequest.id, done.value.requestId));
    expect(row?.facts).toMatchObject({ profileOnly: false });
    // One label per line, which no label can hold, so two boxes never read as one.
    const view = await readGenericPackageView(db, candidateId, done.value.requestId);
    expect(view?.fields.find((f) => f.label === ACK_QUESTION)?.fill).toEqual({
      from: "value",
      value: text,
    });
  });

  // NS-497: a question with a "not" in it, asked of Paul in the employer's own words.
  const CONSENT = "We may use AI notetakers. Opting out will not impact your candidacy.";
  const CONSENT_OPTIONS = ["I consent", "I do not consent"];
  const consentPage = (label: string): GenericFormPage => ({
    ...PAGE,
    fields: [
      ...PAGE.fields,
      {
        locator: "consent",
        kind: "radio_group",
        required: true,
        label,
        options: CONSENT_OPTIONS,
        maxLength: null,
      },
    ],
  });
  const CONSENTED: MappedField = {
    locator: "consent",
    key: { source: "this_application" },
    optionIndex: 1,
    value: "I do not consent",
  };

  it("takes Paul's own pick on a question with a not, with his review, only as worded (NS-497)", async () => {
    await approveOwn(
      "consent",
      CONSENT,
      genericChoiceAnswerId("consent", CONSENT, CONSENT_OPTIONS),
      CONSENTED.value,
    );
    const fields = [NAME, AUTHORIZED, CONSENTED, CV];
    const filed = (label: string) =>
      genericPkg(fields, { firstPage: { page: consentPage(label), fields } });
    expect(await refusal(filed(`${CONSENT} Reply soon.`))).toEqual({
      kind: "InvalidRequest",
      fields: ["package.firstPage.fields.2"],
    });
    expect(await storedFacts(filed(CONSENT))).toMatchObject({ profileOnly: false });
  });

  it("never takes it on a later page", async () => {
    await approveOwn();
    expect(
      await refusal(
        genericPkg([NAME, AUTHORIZED, CV], {
          laterPageValues: [{ key: { source: "this_application" }, value: OWN.value, maxUses: 1 }],
        }),
      ),
    ).toEqual({ kind: "InvalidRequest", fields: ["package.laterPageValues.0"] });
  });
});

describe("the school question (NS-497)", () => {
  const LABEL = "Which university are you currently attending or did you last attend?";
  const OPTIONS = ["University 1", "University 2", "Other (School Not Listed)"];
  const schoolPage = (label = LABEL): GenericFormPage => ({
    ...PAGE,
    fields: [
      ...PAGE.fields,
      {
        locator: "school",
        kind: "select",
        required: true,
        label,
        options: OPTIONS,
        maxLength: null,
      },
    ],
  });
  const pick = (optionIndex: number): MappedField => ({
    locator: "school",
    key: { source: "education", field: "school" },
    optionIndex,
    value: OPTIONS[optionIndex] ?? "",
  });
  const withSchool = (picked: MappedField, label?: string) => {
    const fields = [NAME, AUTHORIZED, picked, CV];
    return genericPkg(fields, { firstPage: { page: schoolPage(label), fields } });
  };
  beforeEach(async () => {
    const [source] = await db
      .select({ id: profileSource.id })
      .from(profileSource)
      .where(eq(profileSource.candidateId, candidateId));
    if (!source) throw new Error("no profile source");
    await db.insert(education).values([
      { candidateId, sourceId: source.id, school: "University 1", endMonth: "2012-05" },
      { candidateId, sourceId: source.id, school: "University 2", endMonth: "2016-05" },
    ]);
  });

  it("takes the newest school in the current resume, always with Paul's review", async () => {
    expect((await readPackageInputs(db, candidateId, applicationId))?.school).toBe("University 2");
    expect(await storedFacts(withSchool(pick(1)))).toMatchObject({ profileOnly: false });
  });

  it("refuses another school, Other, another question and a later page", async () => {
    const refused = { kind: "InvalidRequest", fields: ["package.firstPage.fields.2"] };
    expect(await refusal(withSchool(pick(0)))).toEqual(refused);
    expect(await refusal(withSchool(pick(2)))).toEqual(refused);
    expect(await refusal(withSchool(pick(1), "Which university did you not attend?"))).toEqual(
      refused,
    );
    expect(
      await refusal(
        genericPkg([NAME, AUTHORIZED, CV], {
          laterPageValues: [
            { key: { source: "education", field: "school" }, value: "University 2", maxUses: 1 },
          ],
        }),
      ),
    ).toEqual({ kind: "InvalidRequest", fields: ["package.laterPageValues.0"] });
  });
});

describe("the built-in 'Your profile only' rule (ADR-0050, NS-407)", () => {
  // The rule sends only on a job site Paul switched on (NS-552, ADR-0093), never on a company's own
  // career site: these tests use the job's hosted Lever posting, with Lever switched on.
  const LEVER_POSTING = "00000000-0000-4000-8000-000000000011";
  const LEVER_URL = `https://jobs.lever.co/globex/${LEVER_POSTING}`;
  const onLever = (p: GenericApplicationPackage): GenericApplicationPackage => ({
    ...p,
    applyUrl: `${LEVER_URL}/apply`,
    firstPage: { ...p.firstPage, page: { ...p.firstPage.page, actionHost: "jobs.lever.co" } },
  });
  beforeEach(async () => {
    await db.insert(jobSource).values({
      candidateId,
      jobId,
      url: LEVER_URL,
      method: "ats_api",
      ats: "lever",
      atsPostingId: LEVER_POSTING,
    });
    await admitProfileSites(db, candidateId, ["lever"]);
  });

  it("keeps a package for the company's own career site waiting: the rule never sends there (NS-552)", async () => {
    await scoreJob(40);
    const filed = await request(genericPkg());
    expect(filed.ok ? [filed.value.outcome, filed.value.decision] : filed.error).toEqual([
      { auto: false, why: "no_policies" },
      null,
    ]);
  });

  it("keeps a package waiting while Paul hasn't switched its site on (NS-552)", async () => {
    await scoreJob(40);
    await setKillSwitch(db, {
      candidateId,
      subsystem: "agent:profile-send.lever",
      enabled: false,
      actor: "user",
      reason: "Turned off in a test",
    });
    const filed = await request(onLever(genericPkg()));
    expect(filed.ok ? [filed.value.outcome, filed.value.decision] : filed.error).toEqual([
      { auto: false, why: "no_policies" },
      null,
    ]);
  });

  it("lets the database refuse a profile-rule decision on a site the rule never sends on (NS-552)", async () => {
    await scoreJob(40);
    const filed = await request(genericPkg());
    if (!filed.ok) throw new Error(filed.error.kind);
    await expect(forgeProfileDecision(filed.value.requestId)).rejects.toThrow();
  });

  it("lets the database refuse a profile-rule decision on a site Paul switched off (NS-552)", async () => {
    await scoreJob(40);
    await setKillSwitch(db, {
      candidateId,
      subsystem: "agent:profile-send.lever",
      enabled: false,
      actor: "user",
      reason: "Turned off in a test",
    });
    const filed = await request(onLever(genericPkg()));
    if (!filed.ok) throw new Error(filed.error.kind);
    await expect(forgeProfileDecision(filed.value.requestId)).rejects.toThrow();
  });

  // A field whose label asks something else: the Gate's own reading of it isn't the setting.
  const RELOCATE_PAGE: GenericFormPage = {
    ...PAGE,
    fields: PAGE.fields.map((f) =>
      f.locator === "authorized" ? { ...f, label: "Will you relocate for this role?" } : f,
    ),
  };

  it("sends a package built only from Paul's stored details with no tap, under no policy set", async () => {
    await scoreJob(40);
    const filed = await request(onLever(genericPkg()));
    if (!filed.ok) throw new Error(filed.error.kind);
    expect([
      filed.value.outcome,
      filed.value.decision?.decidedBy,
      filed.value.decision?.ruleName,
    ]).toEqual([{ auto: true, rule: "Your profile only" }, "policy", "Your profile only"]);
  });

  it("keeps every package waiting while Paul has paused it", async () => {
    await scoreJob(40);
    await pauseProfileRule();
    const filed = await request(onLever(genericPkg()));
    expect(filed.ok ? [filed.value.outcome, filed.value.decision] : filed.error).toEqual([
      { auto: false, why: "no_policies" },
      null,
    ]);
  });

  it("keeps a package waiting when a setting fills a box whose label the Gate reads as another question", async () => {
    await scoreJob(40);
    const filed = await request(
      onLever(
        genericPkg([NAME, AUTHORIZED, CV], {
          firstPage: { page: RELOCATE_PAGE, fields: [NAME, AUTHORIZED, CV] },
        }),
      ),
    );
    expect(filed.ok ? [filed.value.outcome, filed.value.decision] : filed.error).toEqual([
      { auto: false, why: "no_policies" },
      null,
    ]);
  });

  it("keeps a package waiting when a setting's question is asked about someone else (NS-277)", async () => {
    await scoreJob(40);
    const spousePage: GenericFormPage = {
      ...PAGE,
      fields: PAGE.fields.map((f) =>
        f.locator === "authorized"
          ? { ...f, label: "Is your spouse authorized to work in the United States?" }
          : f,
      ),
    };
    const filed = await request(
      onLever(
        genericPkg([NAME, AUTHORIZED, CV], {
          firstPage: { page: spousePage, fields: [NAME, AUTHORIZED, CV] },
        }),
      ),
    );
    expect(filed.ok ? [filed.value.outcome, filed.value.decision] : filed.error).toEqual([
      { auto: false, why: "no_policies" },
      null,
    ]);
  });

  it("never counts a package Paul ticked later values on as built only from his details", async () => {
    await scoreJob(40);
    const derived = await deriveGenericPackage(db, candidateId, onLever(genericPkg()), {
      ticked: true,
    });
    expect(derived.ok ? derived.value.facts.profileOnly : derived.error).toBe(false);
  });

  it("keeps a job outside the queue band waiting", async () => {
    // No score stored: no band, so nothing is sent unseen.
    const filed = await request(onLever(genericPkg()));
    expect(filed.ok ? filed.value.decision : filed.error).toBeNull();
  });

  it("lets the database refuse a profile-rule decision on facts the Gate didn't derive as Paul's", async () => {
    await scoreJob(40);
    await pauseProfileRule();
    const filed = await request(
      onLever(
        genericPkg([NAME, AUTHORIZED, CV], {
          firstPage: { page: RELOCATE_PAGE, fields: [NAME, AUTHORIZED, CV] },
        }),
      ),
    );
    if (!filed.ok) throw new Error(filed.error.kind);
    await pauseProfileRule(true);
    await expect(forgeProfileDecision(filed.value.requestId)).rejects.toThrow();
  });

  it("lets the database refuse a profile-rule decision while Paul has paused it", async () => {
    await scoreJob(40);
    await pauseProfileRule();
    const filed = await request(onLever(genericPkg()));
    if (!filed.ok) throw new Error(filed.error.kind);
    await expect(forgeProfileDecision(filed.value.requestId)).rejects.toThrow();
  });

  it("lets the database take a forged-free profile-rule decision on facts the Gate derived as Paul's", async () => {
    await scoreJob(40);
    await pauseProfileRule();
    const filed = await request(onLever(genericPkg()));
    if (!filed.ok) throw new Error(filed.error.kind);
    await pauseProfileRule(true);
    await expect(forgeProfileDecision(filed.value.requestId)).resolves.toBeUndefined();
  });
});

describe("the built-in rule on a site with no switch row (NS-552, ADR-0093)", () => {
  // The job's only source is its Ashby posting, and no switch was ever stored for Ashby: off until
  // Paul turns it on, unlike every other switch.
  it("lets the database refuse a profile-rule decision on a site Paul never switched on (NS-552)", async () => {
    await scoreJob(40);
    const ashbyPosting = "00000000-0000-4000-8000-000000000012";
    const ashbyUrl = `https://jobs.ashbyhq.com/globex/${ashbyPosting}`;
    await db.insert(jobSource).values({
      candidateId,
      jobId,
      url: ashbyUrl,
      method: "ats_api",
      ats: "ashby",
      atsPostingId: ashbyPosting,
    });
    const onAshby = genericPkg(undefined, {
      applyUrl: `${ashbyUrl}/application`,
      firstPage: {
        page: { ...PAGE, actionHost: "jobs.ashbyhq.com" },
        fields: [NAME, AUTHORIZED, CV],
      },
    });
    const filed = await request(onAshby);
    if (!filed.ok) throw new Error(filed.error.kind);
    expect(filed.value.decision).toBeNull();
    await expect(forgeProfileDecision(filed.value.requestId)).rejects.toThrow();
  });

  it("approves Ashby's daily limit of packages once Paul turned Ashby on, then keeps the next waiting (NS-564)", async () => {
    await scoreJob(40);
    const ashbyPosting = "00000000-0000-4000-8000-000000000012";
    const ashbyUrl = `https://jobs.ashbyhq.com/globex/${ashbyPosting}`;
    await db.insert(jobSource).values({
      candidateId,
      jobId,
      url: ashbyUrl,
      method: "ats_api",
      ats: "ashby",
      atsPostingId: ashbyPosting,
    });
    await admitProfileSites(db, candidateId, ["ashby"]);
    const onAshby = () =>
      genericPkg(undefined, {
        applyUrl: `${ashbyUrl}/application`,
        firstPage: {
          page: { ...PAGE, actionHost: "jobs.ashbyhq.com" },
          fields: [NAME, AUTHORIZED, CV],
        },
      });
    const outcomes: unknown[] = [];
    for (let i = 0; i <= PROFILE_SITE_DAILY_LIMIT.ashby; i++) {
      const filed = await request(onAshby());
      outcomes.push(filed.ok ? filed.value.outcome : filed.error);
    }
    expect(outcomes).toEqual([
      ...Array.from({ length: PROFILE_SITE_DAILY_LIMIT.ashby }, () => ({
        auto: true,
        rule: "Your profile only",
      })),
      { auto: false, why: "no_policies" },
    ]);
  });
});

// A policy decision under the built-in rule written straight to the table, as a buggy or hostile
// writer would: only migration 0155's commit-time check stands between it and a send.
async function forgeProfileDecision(requestId: string): Promise<void> {
  await db.transaction(async (tx) => {
    await tx.execute(sql`
      insert into approval_decision
        (candidate_id, request_id, decision, decided_by, rule_name, decided_at, effective_at)
      values (${candidateId}, ${requestId}, 'approved', 'policy', 'Your profile only', now(), now())
    `);
  });
}

describe("hosted form Gate", () => {
  const id = "00000000-0000-4000-8000-000000000011";
  it.each([
    { ats: "lever", postingId: id, url: `https://jobs.lever.co/globex/${id}`, suffix: "/apply" },
    {
      ats: "workable",
      postingId: "globex/A210",
      url: "https://apply.workable.com/globex/j/A210",
      suffix: "/apply/",
    },
  ] as const)(
    "binds $ats to the job's own tenant and posting",
    async ({ ats, postingId, url, suffix }) => {
      await db
        .insert(jobSource)
        .values({ candidateId, jobId, url, method: "ats_api", ats, atsPostingId: postingId });
      const pkg = (applyUrl: string) =>
        genericPkg(undefined, {
          applyUrl,
          firstPage: { page: { ...PAGE, actionHost: new URL(url).hostname }, fields: [NAME, CV] },
        });
      expect(await refusal(pkg(url.replace("globex", "other") + suffix))).toEqual({
        kind: "InvalidRequest",
        fields: ["package.applyUrl"],
      });
      expect(await refusal(pkg(url + suffix))).toBe("filed");
    },
  );
});
