import {
  assignTag,
  type Db,
  genericPackageSchema,
  listPendingApprovals,
  profileSchema,
  readLinkCandidates,
  readPackageInputs,
  readPipelineState,
  saveTailoredResume,
  schema,
  setAddress,
  setApprovalPolicies,
  setContact,
  setPlainEmail,
  setProfileSetting,
  writeProfileImport,
} from "@northstar/db";
import {
  createTestDb,
  seedApplication,
  setGateClock,
  withTriggersOff,
} from "@northstar/db/testing";
import { CandidateId, type GenericApplicationPackage, taggedAddress } from "@northstar/domain";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { preparePackage } from "./prepare.js";
import { prepareApplication } from "./prepare-application.js";
import { oracleQuestionRule, prepareOraclePackage } from "./prepare-oracle.js";

// The Oracle Recruiting Cloud producer (NS-391 slice 4) on the real write paths (PGlite). Nothing
// is opened: the package is built from Paul's stored records alone. Synthetic data only; the seeded
// company is "Example Corp".

const HOST = "acme.fa.us2.oraclecloud.com";
const POSTING = `https://${HOST}/hcmUI/CandidateExperience/en/sites/CX_1/job/1001`;
const CONTACT = {
  firstName: "Test",
  lastName: "Person",
  email: "test@example.com",
  phone: "+1 555 0100",
};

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
  await setGateClock(db, new Date("2026-12-10T12:00:00Z"));
  await db.insert(schema.jobSource).values({
    candidateId,
    jobId,
    url: POSTING,
    method: "jsonld",
    ats: null,
    atsPostingId: null,
  });
});
afterEach(() => close());

const setting = (field: string, qualifier: string | null, value: string) =>
  setProfileSetting(db, { candidateId, field, qualifier: qualifier ?? undefined, value });

// A synthetic postal address: no second line or county, so those parts are listed as none.
const ADDRESS = {
  country: "United States",
  addressLine1: "1 Example Street",
  addressLine2: null,
  city: "Springfield",
  region: "NY",
  postalCode: "10001",
  county: null,
};

// Paul's contact, address, a tailored PDF and some settings: what the package is built from.
async function storeProfile({ withAddress = true } = {}): Promise<void> {
  await setContact(db, { candidateId, contact: CONTACT });
  if (withAddress) await setAddress(db, { candidateId, address: ADDRESS });
  await setting("work_authorization", "United States", "yes");
  await setting("needs_sponsorship", null, "no");
  await setting("age_18_or_older", null, "yes");
  await setting("previously_employed", "Example Corp", "no");
  await setting("previously_employed", "Initech", "yes");
  await setting("salary_expectation", null, "150000");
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

const prepare = () => prepareOraclePackage(db, { candidateId, applicationId });
const status = async () =>
  (await readPackageInputs(db, candidateId, applicationId))?.application.status;
async function storedPackage(): Promise<GenericApplicationPackage | undefined> {
  const [row] = await db.select().from(genericPackageSchema.genericApplicationPackage);
  return row?.package as GenericApplicationPackage | undefined;
}

describe("prepareOraclePackage", () => {
  it("uses the existing tenant alias even if this job already has its own mail tag", async () => {
    await storeProfile();
    const { tag } = await assignTag(db, {
      candidateId,
      target: { tenantKey: "oracle:acme" },
      newTag: () => "abcdef",
    });
    await assignTag(db, { candidateId, target: { applicationId }, newTag: () => "ghijkl" });
    expect((await prepare()).kind).toBe("filed");
    expect(
      (await readLinkCandidates(db, candidateId)).find((row) => row.applicationId === applicationId)
        ?.tenantKey,
    ).toBe("oracle:acme");
    expect((await storedPackage())?.contact.email).toBe(taggedAddress(CONTACT.email, tag));
  });
  it("keeps the site account's tagged address even while Paul applies with his plain email (NS-479)", async () => {
    await storeProfile();
    await setPlainEmail(db, { candidateId, on: true });
    expect((await prepare()).kind).toBe("filed");
    const email = (await storedPackage())?.contact.email ?? "";
    expect(/^test\+ns-[a-z2-7]{6}@example\.com$/.test(email)).toBe(true);
  });

  it("files the email step and the sections' values, and waits for Paul", async () => {
    await storeProfile();
    const result = await prepare();
    const stored = await storedPackage();
    expect([
      result.kind,
      result.kind === "filed" && result.autoApproved,
      await status(),
      (await listPendingApprovals(db, candidateId)).length,
      stored?.applyUrl,
      stored?.firstPage.page.actionHost,
      stored?.firstPage.fields.map((f) => [f.locator, f.key]),
      stored?.oracle,
    ]).toEqual([
      "filed",
      false,
      "awaiting_approval",
      1,
      POSTING,
      HOST,
      [["primary-email", { source: "contact", field: "email" }]],
      { tenantKey: "oracle:acme", signature: "Test Person" },
    ]);
  });

  it("lists only the contact details, the address and the resume: Paul ticks any setting himself", async () => {
    await storeProfile();
    await prepare();
    const stored = await storedPackage();
    expect(stored?.laterPageValues.map((v) => [v.key, v.value])).toEqual([
      [{ source: "contact", field: "firstName" }, "Test"],
      [{ source: "contact", field: "lastName" }, "Person"],
      [{ source: "contact", field: "phone" }, "+1 555 0100"],
      [{ source: "address", field: "country" }, "United States"],
      [{ source: "address", field: "addressLine1" }, "1 Example Street"],
      [{ source: "address", field: "city" }, "Springfield"],
      [{ source: "address", field: "region" }, "NY"],
      [{ source: "address", field: "postalCode" }, "10001"],
      [{ source: "file", file: "resume" }, "Test-Person-resume.pdf"],
    ]);
  });

  it("waits for Paul even under a rule that would approve anything (his decision 4 on #817)", async () => {
    await storeProfile();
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
    if (!set.ok) throw new Error(set.error.kind);
    const result = await prepare();
    expect([
      result.kind === "filed" && [result.autoApproved, result.decision],
      (await listPendingApprovals(db, candidateId)).length,
    ]).toEqual([[false, null], 1]);
  });

  it("names the filed round as a generic one, so the submission run finds it", async () => {
    await storeProfile();
    const result = await prepare();
    const state = await readPipelineState(db, candidateId, applicationId);
    if (result.kind !== "filed") throw new Error(result.kind);
    expect([state?.packageSha256, state?.packageKind]).toEqual([result.packageSha256, "generic"]);
  });

  it("files once when run twice", async () => {
    await storeProfile();
    await prepare();
    const again = await prepare();
    expect([
      again,
      (await listPendingApprovals(db, candidateId)).length,
      (await db.select().from(genericPackageSchema.genericApplicationPackage)).length,
    ]).toEqual([{ kind: "refused", reason: "not_queued" }, 1, 1]);
  });

  it("files nothing and says why while Paul's contact, address or the job's resume is missing", async () => {
    const result = await prepare();
    expect([result, await status()]).toEqual([
      {
        kind: "needs_human",
        reasons: { no_contact: 1, no_address: 1, no_resume_file: 1 },
        recorded: true,
      },
      "queued",
    ]);
  });

  it("files nothing and asks for the address alone when it is the one thing missing", async () => {
    await storeProfile({ withAddress: false });
    const result = await prepare();
    expect([result.kind === "needs_human" && result.reasons, await status()]).toEqual([
      { no_address: 1 },
      "queued",
    ]);
  });

  it("files nothing for a job whose posting isn't on an Oracle candidate site", async () => {
    await storeProfile();
    // A job's sources are append-only (NS-423): the setup swaps this one with triggers off.
    await withTriggersOff(db, () => db.delete(schema.jobSource));
    await db.insert(schema.jobSource).values({
      candidateId,
      jobId,
      url: "https://careers.example.com/jobs/42",
      method: "jsonld",
      ats: null,
      atsPostingId: null,
    });
    const result = await prepare();
    expect([result.kind === "needs_human" && result.reasons, await status()]).toEqual([
      { no_apply_page: 1 },
      "queued",
    ]);
  });
});

describe("routing an Oracle job (NS-391 slice 4b)", () => {
  it("leaves an Oracle posting to its own producer, recording nothing", async () => {
    await storeProfile();
    expect([
      await preparePackage(db, { candidateId, applicationId }),
      await status(),
      await storedPackage(),
    ]).toEqual([{ kind: "oracle" }, "queued", undefined]);
  });

  it("files an Oracle job's package through the one package step, opening nothing", async () => {
    await storeProfile();
    const result = await prepareApplication(db, { candidateId, applicationId });
    expect([result.kind, await status(), (await storedPackage())?.oracle?.tenantKey]).toEqual([
      "filed",
      "awaiting_approval",
      "oracle:acme",
    ]);
  });

  it("stops an Oracle job for Paul through the one package step when his contact is missing", async () => {
    const result = await prepareApplication(db, { candidateId, applicationId });
    expect(result.kind === "needs_human" && result.reasons).toEqual({
      no_contact: 1,
      no_address: 1,
      no_resume_file: 1,
    });
  });
});

describe("oracleQuestionRule (NS-391 slice 4b)", () => {
  it("reads Paul's settings and the job's company from storage for the run", async () => {
    await storeProfile();
    const keyFor = await oracleQuestionRule(db)({ candidateId, applicationId });
    expect([
      keyFor("Will you now or in the future require visa sponsorship?"),
      keyFor("Have you previously been employed by Example Corp?"),
      keyFor("Have you previously been employed by Initech?"),
    ]).toEqual([
      { source: "setting", field: "needs_sponsorship", qualifier: null },
      { source: "setting", field: "previously_employed", qualifier: "Example Corp" },
      null,
    ]);
  });

  it("answers nothing for an application it can't read", async () => {
    const keyFor = await oracleQuestionRule(db)({
      candidateId,
      applicationId: "00000000-0000-4000-8000-000000000000",
    });
    expect(keyFor("Will you now or in the future require visa sponsorship?")).toBeNull();
  });
});
