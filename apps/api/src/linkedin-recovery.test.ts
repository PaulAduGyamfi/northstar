import {
  alertCoverage,
  type Db,
  fitSchema,
  linkAlert,
  listJobs,
  PREFERENCE_DEFAULTS,
  pendingLinkedInDetails,
  profileSchema,
  readFitWhy,
  readJobDetail,
  saveAlert,
  saveIngestedJob,
  savePreferences,
  schema,
  setAlertEmployerUrl,
} from "@northstar/db";
import { createTestDb } from "@northstar/db/testing";
import { CandidateId } from "@northstar/domain";
import { emptyFields } from "@northstar/sources";
import { expect, it, vi } from "vitest";
import { importLinkedInPosting } from "./linkedin-posting.js";
import { recoverLinkedInJobs } from "./linkedin-recovery.js";

const role = { title: "Software Engineer", company: "Example", location: "Austin, TX" };
const description = "Build internal tools.\nRequirements\n- TypeScript";
const url = (id: string) => `https://careers.example.com/jobs/${id}`;
const date = () => new Date(Date.now() - 86_400_000);

async function setup(db: Db) {
  const [candidate] = await db
    .insert(schema.candidate)
    .values({ displayName: "Synthetic" })
    .returning();
  const owner = CandidateId.parse(candidate?.id);
  const seed = async (postingId: string, link = url(postingId)) => {
    await saveAlert(db, owner, postingId.padStart(64, "a"), date(), [{ postingId, ...role }]);
    expect(await setAlertEmployerUrl(db, owner, postingId, link, new Date())).toBe(true);
  };
  async function profile() {
    const [source] = await db
      .insert(profileSchema.profileSource)
      .values({
        candidateId: owner,
        kind: "resume",
        fileName: "resume.md",
        textSha256: "b".repeat(64),
      })
      .returning();
    if (!source) throw Error("fixture");
    await db.insert(profileSchema.experienceAtom).values({
      candidateId: owner,
      sourceId: source.id,
      what: "Built a TypeScript API",
      how: ["TypeScript"],
      sourceQuote: "Built a TypeScript API",
      position: 0,
    });
    await savePreferences(db, {
      candidateId: owner,
      values: { ...PREFERENCE_DEFAULTS, titles: [role.title], locations: ["Austin"] },
      now: new Date(),
    });
  }
  const controller = new AbortController();
  const context = {
    signal: controller.signal,
    allowed: async () => !controller.signal.aborted,
    report: vi.fn(),
  };
  const fetch = vi.fn<typeof globalThis.fetch>();
  const run = () =>
    recoverLinkedInJobs(db, owner, context, () => ({
      resolve: async () => ["93.184.216.34"],
      fetch,
    }));
  return { owner, seed, profile, context, controller, fetch, run };
}

function posting(title = role.title) {
  const ld = {
    "@type": "JobPosting",
    title,
    hiringOrganization: { name: role.company },
    description,
  };
  return new Response(`<script type="application/ld+json">${JSON.stringify(ld)}</script>`, {
    headers: { "content-type": "text/html" },
  });
}

it("repairs old link-only records during a slow employer read, retries missing scores locally and leaves applications alone", async () => {
  const { db, close } = await createTestDb();
  try {
    const t = await setup(db);
    await t.seed("11", `${url("11")}?source=SN_LinkedIn`);
    const board = await saveIngestedJob(db, {
      candidateId: t.owner,
      source: { url: url("11"), method: "jsonld", ats: null, atsPostingId: null },
      fields: { ...emptyFields(), ...role, description },
      mergeInto: null,
    });
    await t.seed("12");
    const before = await importLinkedInPosting(db, t.owner, "12", url("12"), new Date(), {
      ...role,
      description,
    });
    expect(before.saved).toBeTruthy();
    expect((await listJobs(db, t.owner)).every((j) => !j.fit)).toBe(true);
    await t.profile();
    await t.seed("13");
    await t.seed("14", "https://job-boards.greenhouse.io/example/jobs/14");
    const delayed = Promise.withResolvers<Response>();
    t.fetch.mockImplementation(async (address) => {
      if (String(address) === url("13")) return delayed.promise;
      if (String(address).startsWith("https://boards-api.greenhouse.io/v1/boards/example/jobs/14?"))
        return Response.json({
          id: 14,
          title: role.title,
          company_name: role.company,
          content: description,
        });
      throw Error("unexpected request");
    });
    const pending = t.run();
    await vi.waitFor(
      () => expect(t.context.report.mock.calls.filter(([saved]) => saved)).toHaveLength(3),
      { timeout: 5000 },
    );
    expect((await listJobs(db, t.owner)).filter((j) => j.fit)).toHaveLength(3);
    delayed.resolve(posting());
    await pending;
    expect(t.fetch).toHaveBeenCalledTimes(2);
    const linked = (await alertCoverage(db, t.owner, new Date(), true)).listings ?? [];
    expect(linked.find((j) => j.postingId === "11")?.jobId).toBe(board.jobId);
    expect(linked.find((j) => j.postingId === "12")?.jobId).toBe(before.saved?.jobId);
    const ids = linked.flatMap((j) => (j.jobId ? [j.jobId] : []));
    expect(new Set(ids).size).toBe(4);
    expect((await readFitWhy(db, { candidateId: t.owner, jobIds: ids })).size).toBe(4);
    for (const id of ids) {
      expect(await readJobDetail(db, t.owner, id)).toMatchObject({
        title: role.title,
        description: expect.stringContaining("TypeScript"),
        status: "ready",
        fit: { score: expect.any(Number) },
        application: null,
      });
    }
    expect(await pendingLinkedInDetails(db, t.owner, new Date(), 32)).toEqual([]);
    await t.run();
    expect(t.fetch).toHaveBeenCalledTimes(2);
    expect(await db.select().from(fitSchema.fitScore)).toHaveLength(4);
    expect(await db.select().from(schema.application)).toHaveLength(0);
  } finally {
    await close();
  }
}, 30000);

it("keeps the edited draft ID, skips mismatched and unavailable descriptions, and discards a late result after stop", async () => {
  const { db, close } = await createTestDb();
  try {
    const t = await setup(db);
    await t.profile();
    for (const id of ["21", "22", "23"]) await t.seed(id);
    const [draft] = await db
      .insert(schema.job)
      .values({
        candidateId: t.owner,
        url: url("21"),
        status: "draft",
        title: "Edited job",
        firstSeenAt: date(),
      })
      .returning();
    if (!draft) throw Error("fixture");
    await linkAlert(db, t.owner, "21", draft.id);
    t.fetch.mockImplementation(async (input) => {
      if (String(input) === url("21")) return posting();
      if (String(input) === url("22")) return posting("Sales Manager");
      return new Response(null, { status: 404 });
    });
    await t.run();
    expect(await readJobDetail(db, t.owner, draft.id)).toMatchObject({
      title: "Edited job",
      company: role.company,
      status: "ready",
      description,
      fit: { score: expect.any(Number) },
    });
    expect(t.fetch).toHaveBeenCalledTimes(3);
    expect(await listJobs(db, t.owner)).toHaveLength(1);
    t.fetch.mockImplementation(async () => {
      t.controller.abort();
      return posting();
    });
    await t.run();
    expect(await listJobs(db, t.owner)).toHaveLength(1);
  } finally {
    await close();
  }
}, 30000);

it("shares one read for repeated postings and finishes other records after an isolated failure", async () => {
  const { db, close } = await createTestDb();
  try {
    const t = await setup(db);
    await t.profile();
    await t.seed("31");
    await t.seed("32", url("31"));
    await t.seed("33");
    await t.seed("34");
    let first = true;
    t.fetch.mockImplementation(async () => posting());
    await expect(
      recoverLinkedInJobs(db, t.owner, t.context, () => {
        if (first) {
          first = false;
          throw new Error("Transport unavailable");
        }
        return { resolve: async () => ["93.184.216.34"], fetch: t.fetch };
      }),
    ).rejects.toThrow("Could not finish");
    expect(t.fetch).toHaveBeenCalledTimes(2);
    expect(t.context.report).toHaveBeenCalledTimes(4);
    expect((await listJobs(db, t.owner)).filter((job) => job.fit)).toHaveLength(2);
    await t.run();
    expect(await pendingLinkedInDetails(db, t.owner, new Date(), 32)).toEqual([]);
    expect((await listJobs(db, t.owner)).filter((job) => job.fit)).toHaveLength(3);
  } finally {
    await close();
  }
}, 30000);
