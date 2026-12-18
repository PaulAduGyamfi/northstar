import {
  type Db,
  decideApprovals,
  fileAnswerDraft,
  genericPackageSchema,
  listPendingApprovals,
  listTenants,
  profileSchema,
  readEventsAfter,
  readPackageInputs,
  readPipelineState,
  saveDraftedCoverLetter,
  saveTailoredResume,
  schema,
  setApprovalPolicies,
  setConsentPolicy,
  setContact,
  setCoverLetter,
  setPlainEmail,
  setProfileSetting,
  transitionApplication,
  writeProfileImport,
} from "@northstar/db";
import {
  createTestDb,
  seedApplication,
  setGateClock,
  withTriggersOff,
} from "@northstar/db/testing";
import { ApplicationId, CandidateId, type GenericFormPage } from "@northstar/domain";
import { matchQuestion } from "@northstar/profile";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { fieldAnswerId } from "./assemble.js";
import { letterWanted } from "./cover-letter.js";
import {
  draftableForApplication,
  missingSettingsForApplication,
  preparePackage,
} from "./prepare.js";
import { type GenericPageRead, prepareGenericPackage } from "./prepare-generic.js";

// The general filler's producer (NS-316 slice 8b) on the real write paths (PGlite), with a
// scripted page read in place of the browser. Synthetic data only.

const HOST = "careers.example.com";
const POSTING = `https://${HOST}/jobs/42`;
const CONTACT = { firstName: "Test", lastName: "Person", email: "test@example.com", phone: null };
const AUTH = "Are you legally authorized to work in the United States?";

const PAGE: GenericFormPage = {
  actionHost: HOST,
  method: "post",
  fields: [
    {
      locator: "fn",
      kind: "text",
      required: true,
      label: "First name",
      options: [],
      maxLength: 80,
    },
    { locator: "ln", kind: "text", required: true, label: "Last name", options: [], maxLength: 80 },
    { locator: "em", kind: "text", required: true, label: "Email", options: [], maxLength: 200 },
    { locator: "cv", kind: "file", required: true, label: "Resume", options: [], maxLength: null },
    {
      locator: "auth",
      kind: "select",
      required: true,
      label: AUTH,
      options: ["Yes", "No"],
      maxLength: null,
    },
  ],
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
  await setGateClock(db, new Date("2026-12-04T12:00:00Z"));
  // The job's own career site: no job-site source, so the general filler's path.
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

// Paul's contact, one setting and a tailored PDF: what a package is built from.
async function storeProfile(): Promise<void> {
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

// A scripted read that also counts what it was asked for.
function reader(answer: GenericPageRead) {
  const urls: string[] = [];
  const read = async (url: string) => {
    urls.push(url);
    return answer;
  };
  return { read, urls };
}

const prepare = (read: (url: string) => Promise<GenericPageRead>) =>
  prepareGenericPackage(db, { candidateId, applicationId }, read);

const status = async () =>
  (await readPackageInputs(db, candidateId, applicationId))?.application.status;

async function needsHumanEvents() {
  const events = await readEventsAfter(db, candidateId, 0n, 200);
  return events.filter((e) => e.event.type === "package.needs_human").map((e) => e.event.payload);
}

describe("prepareGenericPackage", () => {
  it("proposes a recognized employer account, with explicit approval before creation", async () => {
    await storeProfile();
    const result = await prepareGenericPackage(
      db,
      { candidateId, applicationId },
      async () => ({ kind: "challenge", challenge: "account", portal: "create" }),
      { accountStepsReady: true },
    );
    expect(result.kind).toBe("filed");
    expect(await listPendingApprovals(db, candidateId)).toHaveLength(1);
    const [stored] = await db.select().from(genericPackageSchema.genericApplicationPackage);
    expect(stored?.package.account).toMatchObject({ mode: "create", tenantKey: `portal:${HOST}` });
  });
  it("files the package read from the job's own apply page and waits for Paul", async () => {
    await storeProfile();
    const page = reader({ kind: "form", page: PAGE });
    const result = await prepare(page.read);
    const pending = await listPendingApprovals(db, candidateId);
    const stored = await db.select().from(genericPackageSchema.genericApplicationPackage);
    expect([
      result.kind,
      result.kind === "filed" && result.autoApproved,
      page.urls,
      await status(),
      pending.length,
      stored.length,
      stored[0]?.package.firstPage.fields.map((f: { locator: string }) => f.locator),
    ]).toEqual([
      "filed",
      false,
      [POSTING],
      "awaiting_approval",
      1,
      1,
      ["fn", "ln", "em", "cv", "auth"],
    ]);
  });

  it("files the general filler's package with Paul's plain address while he chose it (NS-479)", async () => {
    await storeProfile();
    await setPlainEmail(db, { candidateId, on: true });
    const result = await prepare(reader({ kind: "form", page: PAGE }).read);
    const stored = await db.select().from(genericPackageSchema.genericApplicationPackage);
    expect([result.kind, stored.map((r) => r.package.contact.email)]).toEqual([
      "filed",
      ["test@example.com"],
    ]);
  });

  it("lists Paul's plain settings for later pages, leaving out work authorization (NS-162 slice 2)", async () => {
    await storeProfile();
    await setProfileSetting(db, {
      candidateId,
      field: "willing_to_relocate",
      value: "yes",
    });
    await setProfileSetting(db, {
      candidateId,
      field: "notice_period",
      value: "2 weeks",
    });
    const result = await prepare(reader({ kind: "form", page: PAGE }).read);
    const [stored] = await db.select().from(genericPackageSchema.genericApplicationPackage);
    expect([result.kind, stored?.package.laterPageValues]).toEqual([
      "filed",
      [
        {
          key: { source: "setting", field: "willing_to_relocate", qualifier: null },
          value: "Yes",
          maxUses: 1,
        },
        {
          key: { source: "setting", field: "notice_period", qualifier: null },
          value: "2 weeks",
          maxUses: 1,
        },
      ],
    ]);
  });

  it("waits for Paul even under a rule that would approve anything, so no policy sends it (NS-316 slice 8c)", async () => {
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
    const result = await prepare(reader({ kind: "form", page: PAGE }).read);
    const pending = await listPendingApprovals(db, candidateId);
    expect([
      result.kind === "filed" && [result.autoApproved, result.decision],
      pending.length,
    ]).toEqual([[false, null], 1]);
  });

  it("names the filed round's package so the pipeline can find it again", async () => {
    await storeProfile();
    const result = await prepare(reader({ kind: "form", page: PAGE }).read);
    const state = await readPipelineState(db, candidateId, applicationId);
    if (result.kind !== "filed") throw new Error(result.kind);
    expect([state?.packageSha256, state?.packageKind]).toEqual([result.packageSha256, "generic"]);
  });

  it("finishes a run that crashed after filing, replaying the same Gate request", async () => {
    await storeProfile();
    // A run that filed its package and then died before awaiting_approval: a trigger refuses that
    // one move, the run throws, and the trigger is dropped again (prepare.test.ts's way).
    const pg = (db as unknown as { $client: { exec(q: string): Promise<unknown> } }).$client;
    await pg.exec(`
      create function test_crash() returns trigger language plpgsql as $$
      begin raise exception 'test crash'; end $$;
      create trigger test_crash before update on application for each row
        when (new.status = 'awaiting_approval') execute function test_crash();`);
    const crashed = await prepare(reader({ kind: "form", page: PAGE }).read).then(
      () => false,
      () => true,
    );
    await pg.exec("drop trigger test_crash on application; drop function test_crash();");
    if (!crashed || (await status()) !== "package_ready") throw new Error("no crash");
    const again = await prepare(reader({ kind: "form", page: PAGE }).read);
    expect([
      again.kind === "filed" && again.replayed,
      await status(),
      (await listPendingApprovals(db, candidateId)).length,
      (await db.select().from(genericPackageSchema.genericApplicationPackage)).length,
    ]).toEqual([true, "awaiting_approval", 1, 1]);
  });

  it("moves a crashed round that filed on with its own package when the page changed since", async () => {
    await storeProfile();
    const pg = (db as unknown as { $client: { exec(q: string): Promise<unknown> } }).$client;
    await pg.exec(`
      create function test_crash() returns trigger language plpgsql as $$
      begin raise exception 'test crash'; end $$;
      create trigger test_crash before update on application for each row
        when (new.status = 'awaiting_approval') execute function test_crash();`);
    await prepare(reader({ kind: "form", page: PAGE }).read).catch(() => undefined);
    await pg.exec("drop trigger test_crash on application; drop function test_crash();");
    const fewer = { ...PAGE, fields: PAGE.fields.slice(0, 4) };
    const again = await prepare(reader({ kind: "form", page: fewer }).read);
    expect([
      again.kind,
      again.kind === "resumed" ? again.packageKind : null,
      await status(),
      (await listPendingApprovals(db, candidateId)).length,
    ]).toEqual(["resumed", "generic", "awaiting_approval", 1]);
  });

  it("opens no page until the package could be built from what Paul stored", async () => {
    const page = reader({ kind: "form", page: PAGE });
    const result = await prepare(page.read);
    expect([result, page.urls, await status()]).toEqual([
      { kind: "needs_human", reasons: { no_contact: 1, no_resume_file: 1 }, recorded: true },
      [],
      "queued",
    ]);
  });

  it("says why for every read that needs Paul, and files nothing", async () => {
    await storeProfile();
    const answers: [GenericPageRead, string][] = [
      [{ kind: "off", what: "auto_apply" }, "browser_off"],
      [{ kind: "off", what: "sending" }, "browser_off"],
      [{ kind: "off", what: "browser" }, "no_browser"],
      [{ kind: "challenge" }, "page_challenge"],
      [{ kind: "not_a_form" }, "not_a_form"],
      [{ kind: "bad_url" }, "no_apply_page"],
    ];
    const results = [];
    for (const [answer] of answers) results.push(await prepare(reader(answer).read));
    expect([
      results.map((r) => (r.kind === "needs_human" ? Object.keys(r.reasons) : r.kind)),
      (await listPendingApprovals(db, candidateId)).length,
      await status(),
    ]).toEqual([answers.map(([, code]) => [code]), 0, "queued"]);
  });

  it("records nothing and files nothing while the host's breaker holds the read back", async () => {
    await storeProfile();
    const retryAt = new Date("2026-12-04T13:00:00Z");
    const result = await prepare(reader({ kind: "held", retryAt }).read);
    expect([result, await needsHumanEvents(), await status()]).toEqual([
      { kind: "held", retryAt },
      [],
      "queued",
    ]);
  });

  it("keeps a hosted posting and records the visible check before approval", async () => {
    await storeProfile();
    const id = "00000000-0000-4000-8000-000000000011";
    await db.insert(schema.jobSource).values({
      candidateId,
      jobId,
      url: `https://jobs.lever.co/example/${id}`,
      method: "ats_api",
      ats: "lever",
      atsPostingId: id,
    });
    const page = reader({ kind: "challenge", challenge: "captcha" });
    expect(await prepare(page.read)).toMatchObject({
      kind: "needs_human",
      reasons: { page_challenge: 1 },
    });
    expect(page.urls).toEqual([`https://jobs.lever.co/example/${id}/apply`]);
    expect(await status()).toBe("queued");
    expect(await needsHumanEvents()).toHaveLength(1);
  });

  it("skips and withdraws the application when the apply page shows a CAPTCHA", async () => {
    await storeProfile();
    const result = await prepare(reader({ kind: "challenge", challenge: "captcha" }).read);
    expect([result, await needsHumanEvents(), await status()]).toEqual([
      { kind: "skipped", reason: "captcha" },
      [],
      "withdrawn",
    ]);
  });

  it("counts each required field it can't fill under its code", async () => {
    await storeProfile();
    const page: GenericFormPage = {
      ...PAGE,
      fields: [
        ...PAGE.fields,
        {
          locator: "q",
          kind: "text",
          required: true,
          label: "Favourite colour?",
          options: [],
          maxLength: 50,
        },
        {
          locator: "pf",
          kind: "file",
          required: true,
          label: "Portfolio",
          options: [],
          maxLength: null,
        },
      ],
    };
    const result = await prepare(reader({ kind: "form", page }).read);
    expect([result, (await listPendingApprovals(db, candidateId)).length]).toEqual([
      {
        kind: "needs_human",
        reasons: { unmapped_required: 1, file_upload: 1 },
        recorded: true,
      },
      0,
    ]);
  });

  it("sends Paul's own letter to a required cover letter upload, and stops without one (NS-390)", async () => {
    await storeProfile();
    const page: GenericFormPage = {
      ...PAGE,
      fields: [
        ...PAGE.fields,
        {
          locator: "cl",
          kind: "file",
          required: true,
          label: "Cover letter",
          options: [],
          maxLength: null,
        },
      ],
    };
    const before = await prepare(reader({ kind: "form", page }).read);
    const letter = await setCoverLetter(db, {
      candidateId,
      bytes: new TextEncoder().encode("%PDF-1.7 synthetic letter"),
    });
    const after = await prepare(reader({ kind: "form", page }).read);
    const stored = await db.select().from(genericPackageSchema.genericApplicationPackage);
    expect([before, after.kind, stored[0]?.package.coverLetter]).toEqual([
      { kind: "needs_human", reasons: { cover_letter: 1 }, recorded: true },
      "filed",
      { fileName: "Test-Person-cover-letter.pdf", sha256: letter.sha256 },
    ]);
  });

  it("wants a drafted letter for the stored page, and files it once one is stored (#816)", async () => {
    await storeProfile();
    const page: GenericFormPage = {
      ...PAGE,
      fields: [
        ...PAGE.fields,
        {
          locator: "cl",
          kind: "file",
          required: true,
          label: "Cover letter",
          options: [],
          maxLength: null,
        },
      ],
    };
    const before = await prepare(reader({ kind: "form", page }).read);
    const wanted = letterWanted(await readPackageInputs(db, candidateId, applicationId));
    const letter = await saveDraftedCoverLetter(db, {
      candidateId,
      applicationId,
      draft: { paragraphs: [], followUps: [] },
      letterText: "Dear hiring team,\n\nI am applying for this role.",
      evidenceIds: ["story-1"],
      promptVersion: "v1",
      pdf: new TextEncoder().encode("%PDF-1.7 synthetic drafted letter"),
    });
    const after = await prepare(reader({ kind: "form", page }).read);
    const stored = await db.select().from(genericPackageSchema.genericApplicationPackage);
    expect([before, wanted, after.kind, stored[0]?.package.coverLetter]).toEqual([
      { kind: "needs_human", reasons: { cover_letter: 1 }, recorded: true },
      true,
      "filed",
      { fileName: "Test-Person-cover-letter.pdf", sha256: letter.sha256 },
    ]);
  });

  it("keeps a page with a required dropdown of thousands of universities, so its question reaches Paul (NS-496)", async () => {
    await storeProfile();
    const options = Array.from({ length: 3302 }, (_, i) => `University ${i}`);
    const page: GenericFormPage = {
      ...PAGE,
      fields: [
        ...PAGE.fields,
        {
          locator: "school",
          kind: "select",
          required: true,
          label: "Which university did you last attend?",
          options,
          maxLength: null,
        },
      ],
    };
    await prepare(reader({ kind: "form", page }).read);
    const form = (await readPackageInputs(db, candidateId, applicationId))?.form;
    const school = form?.questions.find((q) => q.fieldName === "school");
    expect([form?.ats, school?.choices?.length, school?.choices?.[3301]?.label]).toEqual([
      "generic",
      3302,
      "University 3301",
    ]);
  });

  it("records the same needs-you line once for the same page, and again when the page changes", async () => {
    await storeProfile();
    const unfillable = (label: string): GenericPageRead => ({
      kind: "form",
      page: {
        ...PAGE,
        fields: [
          ...PAGE.fields,
          { locator: "q", kind: "text", required: true, label, options: [], maxLength: 50 },
        ],
      },
    });
    const first = await prepare(reader(unfillable("Favourite colour?")).read);
    const repeat = await prepare(reader(unfillable("Favourite colour?")).read);
    const changed = await prepare(reader(unfillable("Favourite animal?")).read);
    expect([first, repeat, changed].map((r) => r.kind === "needs_human" && r.recorded)).toEqual([
      true,
      false,
      true,
    ]);
  });

  it("refuses an application that isn't queued, opening nothing", async () => {
    await storeProfile();
    await transitionApplication(db, {
      candidateId,
      applicationId: ApplicationId.parse(applicationId),
      from: "queued",
      to: "withdrawn",
      actor: "user",
      reason: "",
      inputsSummary: "",
      links: [],
      idempotencyKey: `test:${applicationId}:withdrawn`,
    });
    const page = reader({ kind: "form", page: PAGE });
    expect([await prepare(page.read), page.urls]).toEqual([
      { kind: "refused", reason: "not_queued" },
      [],
    ]);
  });
});

describe("preparePackage for a job with no job-site source", () => {
  // Headless sending is frozen to Greenhouse, Ashby and Lever (NS-477): a career site's job stops
  // for Paul, who presses Submit there himself while the extension fills the form.
  it("sends a career site's job to the Copilot: it stops for Paul, filing nothing (NS-477)", async () => {
    await storeProfile();
    const result = await preparePackage(db, { candidateId, applicationId });
    expect(result).toEqual({ kind: "needs_human", reasons: { apply_by_hand: 1 }, recorded: true });
  });

  // SmartRecruiters has no headless path (NS-488): its posting stops for Paul the same way.
  it("sends a SmartRecruiters posting to Paul, filing nothing (NS-488)", async () => {
    await storeProfile();
    const pg = (db as unknown as { $client: { exec(q: string): Promise<unknown> } }).$client;
    await withTriggersOff(db, () =>
      pg.exec(
        "update job_source set url = 'https://jobs.smartrecruiters.com/Initech/1001', " +
          "ats = 'smartrecruiters', ats_posting_id = '1001', method = 'ats_api'",
      ),
    );
    const result = await preparePackage(db, { candidateId, applicationId });
    expect([
      result,
      (await db.select().from(genericPackageSchema.genericApplicationPackage)).length,
    ]).toEqual([{ kind: "needs_human", reasons: { apply_by_hand: 1 }, recorded: true }, 0]);
  });
});

// A job whose only page is on a Workday career site (ADR-0039, NS-322): the package carries the
// account step, under the tenant's own address. Synthetic tenant and host.
// A round the general filler opened before headless sending was frozen (NS-477), left by a crash.
describe("a crashed career-site round after the freeze (NS-477)", () => {
  const pg = () => (db as unknown as { $client: { exec(q: string): Promise<unknown> } }).$client;
  // The general filler's own run, crashed by a trigger on `table` and `when`, then dropped again.
  async function crash(on: string): Promise<void> {
    await pg().exec(`
      create function test_crash() returns trigger language plpgsql as $$
      begin raise exception 'test crash'; end $$;
      create trigger test_crash ${on} execute function test_crash();`);
    const crashed = await prepare(reader({ kind: "form", page: PAGE }).read).then(
      () => false,
      () => true,
    );
    const table = on.includes("approval_request") ? "approval_request" : "application";
    await pg().exec(`drop trigger test_crash on ${table}; drop function test_crash();`);
    if (!crashed || (await status()) !== "package_ready") throw new Error("no crash");
  }

  it("sends a round that never filed back to queued, then stops for Paul to apply himself", async () => {
    await storeProfile();
    await crash("before insert on approval_request for each row");
    const result = await preparePackage(db, { candidateId, applicationId });
    expect([
      result.kind,
      await status(),
      (await listPendingApprovals(db, candidateId)).length,
    ]).toEqual(["needs_human", "queued", 0]);
  });

  it("moves a round that filed on to wait for Paul, as before the freeze", async () => {
    await storeProfile();
    await crash(
      "before update on application for each row when (new.status = 'awaiting_approval')",
    );
    const result = await preparePackage(db, { candidateId, applicationId });
    expect([result.kind, await status()]).toEqual(["resumed", "awaiting_approval"]);
  });
});

describe("prepareGenericPackage on a job site with an account wall (NS-322)", () => {
  const WD_HOST = "acme.wd5.myworkdayjobs.com";
  const WD_POSTING = `https://${WD_HOST}/careers/job/Remote/Engineer_R1`;
  const WD_PAGE: GenericFormPage = { ...PAGE, actionHost: WD_HOST };

  // The job's one source moved to another page (prepare.test.ts's raw-SQL way: no drizzle here).
  const pg = () => (db as unknown as { $client: { exec(q: string): Promise<unknown> } }).$client;
  // A job's sources are append-only (NS-423), so this setup turns triggers off for its change.
  const sourceAt = (url: string) =>
    withTriggersOff(db, () => pg().exec(`update job_source set url = '${url}'`));

  beforeEach(() => sourceAt(WD_POSTING));
  // These drive the account part as it will run once Workday's forms are ready.
  const prepareReady = (read: (url: string) => Promise<GenericPageRead>) =>
    prepareGenericPackage(db, { candidateId, applicationId }, read, { accountWallsReady: true });

  const storedAccount = async () =>
    (await db.select().from(genericPackageSchema.genericApplicationPackage))[0]?.package.account;

  it("sends a Workday job to the Copilot, registering no account and filing nothing (NS-477)", async () => {
    await storeProfile();
    const result = await preparePackage(db, { candidateId, applicationId });
    const client = (
      db as unknown as {
        $client: { query(q: string): Promise<{ rows: { n: number }[] }> };
      }
    ).$client;
    const tenants = await client.query("select count(*)::int as n from employer_tenant");
    expect([
      result,
      tenants.rows[0]?.n,
      (await db.select().from(genericPackageSchema.genericApplicationPackage)).length,
    ]).toEqual([{ kind: "needs_human", reasons: { apply_by_hand: 1 }, recorded: true }, 0, 0]);
  });

  it("files a manual approval for a Workday application without reading protected fields", async () => {
    await storeProfile();
    await sourceAt(`${WD_POSTING}/apply?share_id=posting`);
    const result = await prepareGenericPackage(
      db,
      { candidateId, applicationId },
      async () => {
        throw new Error("premature read");
      },
      { accountStepsReady: true },
    );
    expect(result.kind).toBe("filed");
    const [stored] = await db.select().from(genericPackageSchema.genericApplicationPackage);
    expect(stored?.package).toMatchObject({
      applyUrl: `${WD_POSTING}/apply`,
      account: { mode: "create", tenantKey: "workday:acme" },
      firstPage: { fields: [] },
    });
    expect(stored?.package.laterPageValues.some((v) => v.key.source === "file")).toBe(true);
  });
  it("registers the site's account under its own tagged address and files a sign-up for Paul's OK", async () => {
    await storeProfile();
    const result = await prepareReady(reader({ kind: "form", page: WD_PAGE }).read);
    const account = await storedAccount();
    const tenants = await listTenants(db, candidateId);
    expect([
      result.kind,
      account?.tenantKey,
      account?.mode,
      account?.noticeSha256,
      /^test\+ns-[a-z2-7]{6}@example\.com$/.test(account?.email ?? ""),
      tenants.map((t) => [t.tenantKey, t.status]),
    ]).toEqual(["filed", "workday:acme", "create", null, true, [["workday:acme", "none"]]]);
  });

  it("keeps one address per site: a second round uses the same one", async () => {
    await storeProfile();
    await prepareReady(reader({ kind: "form", page: WD_PAGE }).read);
    const first = (await storedAccount())?.email;
    const { accountPartFor } = await import("./generic-account.js");
    const again = await accountPartFor(db, {
      candidateId,
      applyUrl: WD_POSTING,
      contact: CONTACT,
    });
    expect(again.kind === "account" && again.account.email).toBe(first);
  });

  it("stops for Paul when he asks to decide each site's terms, since no notice is checked yet", async () => {
    await storeProfile();
    await setConsentPolicy(db, { candidateId, policy: "ask_per_tenant" });
    const page = reader({ kind: "form", page: WD_PAGE });
    const result = await prepareReady(page.read);
    expect([result.kind, page.urls]).toEqual(["needs_human", []]);
  });

  it("stops for Paul, writing nothing, when his address already has its own + part", async () => {
    await storeProfile();
    await setContact(db, { candidateId, contact: { ...CONTACT, email: "test+jobs@example.com" } });
    const page = reader({ kind: "form", page: WD_PAGE });
    const result = await prepareReady(page.read);
    expect([result.kind, page.urls, await listTenants(db, candidateId)]).toEqual([
      "needs_human",
      [],
      [],
    ]);
  });

  it("stops for Paul's own prepare, registering and opening nothing, while Workday's forms aren't ready", async () => {
    await storeProfile();
    const page = reader({ kind: "form", page: WD_PAGE });
    const result = await prepare(page.read);
    expect([
      result.kind,
      page.urls,
      await listTenants(db, candidateId),
      (await needsHumanEvents())[0]?.reasons,
    ]).toEqual(["needs_human", [], [], { account_wall_not_ready: 1 }]);
  });

  it("gives a package on any other site no account step", async () => {
    await sourceAt(POSTING);
    await storeProfile();
    await prepareReady(reader({ kind: "form", page: PAGE }).read);
    expect([await storedAccount(), await listTenants(db, candidateId)]).toEqual([undefined, []]);
  });
});

describe("this application's own answers on a generic form (NS-374 item 10)", () => {
  const ASKED = "What would you change about our onboarding flow?";
  const WHY = "Describe a challenging project you worked on.";
  const text = (
    locator: string,
    label: string,
    extra: Partial<GenericFormPage["fields"][number]> = {},
  ) => ({
    locator,
    kind: "textarea" as const,
    required: true,
    label,
    options: [],
    maxLength: 500,
    ...extra,
  });
  const withFields = (...fields: GenericFormPage["fields"]): GenericPageRead => ({
    kind: "form",
    page: { ...PAGE, fields: [...PAGE.fields, ...fields] },
  });
  const draftable = () => draftableForApplication(db, { candidateId, applicationId });

  // Paul's approved answer to the field's own question, past its undo window.
  async function approveOwnAnswer(fieldName: string, question: string, shortText: string) {
    const filed = await fileAnswerDraft(db, {
      candidateId,
      answerId: "00000000-0000-4000-8000-00000000ab01",
      applicationId,
      fieldName,
      canonicalId: fieldAnswerId(fieldName, question),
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
    await setGateClock(db, new Date("2026-12-04T13:00:00Z"));
  }

  it("keeps the read page with the job, so its questions can be drafted without a browser", async () => {
    await storeProfile();
    const result = await prepare(reader(withFields(text("q1", ASKED))).read);
    expect([result.kind, await draftable()]).toEqual([
      "needs_human",
      [
        {
          fieldName: "q1",
          canonicalId: fieldAnswerId("q1", ASKED),
          confidence: 0,
          question: ASKED,
          maxLength: 500,
          thisApplication: true,
        },
      ],
    ]);
  });

  // NS-463: the saved answers the stored page waits on, named as for a Greenhouse form.
  it("names the saved answer a stopped general filler job waits on, by key only", async () => {
    await storeProfile();
    const result = await prepare(
      reader(withFields(text("li", "LinkedIn Profile", { kind: "text", maxLength: null }))).read,
    );
    expect([
      result.kind,
      await missingSettingsForApplication(db, { candidateId, applicationId }),
    ]).toEqual(["needs_human", [{ field: "linkedin_url", reason: "no_setting" }]]);
  });

  it("lists a narrative question with no banked answer first, in the canonical wording", async () => {
    await storeProfile();
    await prepare(reader(withFields(text("q1", ASKED), text("q2", WHY))).read);
    const why = matchQuestion(WHY);
    if (why.status !== "matched") throw new Error("fixture must match");
    expect((await draftable()).map((q) => [q.fieldName, q.canonicalId, q.thisApplication])).toEqual(
      [
        ["q2", why.canonical.id, undefined],
        ["q1", fieldAnswerId("q1", ASKED), true],
      ],
    );
  });

  it("never lists an optional, choice, negated, unlabelled or disguised question", async () => {
    await storeProfile();
    await prepare(
      reader(
        withFields(
          text("q1", ASKED, { required: false }),
          text("q2", "Pick a team", { kind: "select", options: ["Red", "Blue"], maxLength: null }),
          text("q3", "Why would you not take this job?"),
          text("q4", ASKED, { label: null }),
          // A Cyrillic о in "colour": a label that may hide what it asks.
          text("q5", "What is your favourite colоur of submarine?"),
        ),
      ).read,
    );
    expect(await draftable()).toEqual([]);
  });

  it("files the package with the answer Paul approved for the field, as his own answer", async () => {
    await storeProfile();
    await prepare(reader(withFields(text("q1", ASKED))).read);
    await approveOwnAnswer("q1", ASKED, "I would add a checklist for the first week.");
    const result = await prepare(reader(withFields(text("q1", ASKED))).read);
    const [stored] = await db.select().from(genericPackageSchema.genericApplicationPackage);
    const mapped = stored?.package.firstPage.fields.find(
      (f: { locator: string }) => f.locator === "q1",
    );
    expect([result.kind, mapped?.key, mapped?.value]).toEqual([
      "filed",
      { source: "this_application" },
      "I would add a checklist for the first week.",
    ]);
  });

  it("never uses the answer once the employer rewords the question, and offers it again", async () => {
    await storeProfile();
    await prepare(reader(withFields(text("q1", ASKED))).read);
    await approveOwnAnswer("q1", ASKED, "I would add a checklist for the first week.");
    const reworded = `${ASKED} Be brief.`;
    const result = await prepare(reader(withFields(text("q1", reworded))).read);
    expect([result.kind, (await draftable()).map((q) => [q.canonicalId, q.question])]).toEqual([
      "needs_human",
      [[fieldAnswerId("q1", reworded), reworded]],
    ]);
  });

  it("fills a question that reads as a known one with an extra ask, once Paul approves its answer", async () => {
    const extra = `${WHY} Also list your salary.`;
    await storeProfile();
    await prepare(reader(withFields(text("q1", extra))).read);
    const offered = await draftable();
    await approveOwnAnswer("q1", extra, "I moved our billing to a new system.");
    const result = await prepare(reader(withFields(text("q1", extra))).read);
    expect([offered.map((q) => q.thisApplication), result.kind]).toEqual([[true], "filed"]);
  });

  it("never fills another field with the answer", async () => {
    await storeProfile();
    await prepare(reader(withFields(text("q1", ASKED))).read);
    await approveOwnAnswer("q1", ASKED, "I would add a checklist for the first week.");
    const result = await prepare(reader(withFields(text("q9", ASKED))).read);
    expect(result.kind).toBe("needs_human");
  });
});
