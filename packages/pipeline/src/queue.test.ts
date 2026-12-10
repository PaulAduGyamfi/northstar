import { randomUUID } from "node:crypto";
import {
  type Db,
  fitSchema,
  PREFERENCE_DEFAULTS,
  profileSchema,
  readEventsAfter,
  recordDuplicateSuggestion,
  saveFitScore,
  savePreferences,
  schema,
  writeProfileImport,
} from "@northstar/db";
import { createTestDb } from "@northstar/db/testing";
import { CandidateId } from "@northstar/domain";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  ACCOUNT_WALL_FORMS_READY,
  MAX_QUEUE_AGE_DAYS,
  MAX_QUEUE_DAILY_CAP,
  queueKey,
  queueMayOpen,
  queueReadyJobs,
} from "./queue.js";

// The queueing rule (NS-280 slice 1) on the real write paths (PGlite). Synthetic jobs only.

let db: Db;
let close: () => Promise<void>;
let candidateId: CandidateId;
let companyId: string;
let preferenceId: string;
let sourceId: string;

beforeEach(async () => {
  ({ db, close } = await createTestDb());
  const [c] = await db
    .insert(schema.candidate)
    .values({ displayName: "Test Candidate" })
    .returning();
  if (!c) throw new Error("no candidate");
  candidateId = CandidateId.parse(c.id);
  const [co] = await db
    .insert(schema.company)
    .values({ candidateId, name: "Example Corp" })
    .returning();
  companyId = co?.id ?? "";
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
  sourceId = source?.id ?? "";
  await savePreferences(db, { candidateId, values: PREFERENCE_DEFAULTS, now: new Date() });
  const [pref] = await db
    .select({ id: fitSchema.searchPreference.id })
    .from(fitSchema.searchPreference);
  preferenceId = pref?.id ?? "";
});

afterEach(() => close());

// A ready job scored in the queue band; `hoursAgo` orders freshness. Each at its own company by
// default, so these cap tests never meet NS-354's one-company rule; `sameCompany` shares one.
// Its one source is a Greenhouse posting, a job Northstar can prepare (NS-380), unless `ats` names
// another job site.
async function queueBandJob(
  hoursAgo = 1,
  sameCompany = false,
  ats = "greenhouse",
  postedAt: Date | null = null,
): Promise<string> {
  let jobCompany = companyId;
  if (!sameCompany) {
    const [co] = await db
      .insert(schema.company)
      .values({ candidateId, name: `Example ${randomUUID()}` })
      .returning();
    jobCompany = co?.id ?? "";
  }
  const [j] = await db
    .insert(schema.job)
    .values({
      candidateId,
      companyId: jobCompany,
      title: "Backend Engineer",
      url: `https://jobs.example.com/${randomUUID()}`,
      status: "ready",
      firstSeenAt: new Date(Date.now() - hoursAgo * 3_600_000),
      postedAt,
    })
    .returning();
  if (!j) throw new Error("no job");
  await db.insert(schema.jobSource).values({
    candidateId,
    jobId: j.id,
    url: `https://boards.example.com/${ats}/${randomUUID()}`,
    method: "ats_api",
    ats,
    atsPostingId: randomUUID(),
  });
  await saveFitScore(db, {
    candidateId,
    now: new Date(),
    jobId: j.id,
    preferenceId,
    preferenceVersion: 1,
    profileSourceId: sourceId,
    jobFingerprint: "f".repeat(64),
    score: 90,
    band: "queue",
    reason: "ok",
    stretch: false,
    components: {},
    evidence: {},
  });
  return j.id;
}

const applications = () =>
  db
    .select({ jobId: schema.application.jobId, status: schema.application.status })
    .from(schema.application);

describe("queueReadyJobs (NS-280 slice 1)", () => {
  it("queues each job in the queue band once, started by Northstar, even when run twice", async () => {
    const a = await queueBandJob(2);
    const b = await queueBandJob(1);
    const first = await queueReadyJobs(db, candidateId, { dailyCap: 10 });
    const second = await queueReadyJobs(db, candidateId, { dailyCap: 10 });
    const created = (await readEventsAfter(db, candidateId, 0n, 100))
      .map((e) => e.event)
      .filter((e) => e.type === "application.created")
      .map((e) => [e.payload.jobId, e.payload.to, e.payload.startedBy, e.idempotencyKey]);
    expect([first, second, created.sort()]).toEqual([
      {
        queued: 2,
        replayed: 0,
        capped: 0,
        missing: 0,
        taken: 0,
        sameCompany: 0,
        cantPrepare: 0,
        tooOld: 0,
        duplicate: 0,
      },
      {
        queued: 0,
        replayed: 0,
        capped: 0,
        missing: 0,
        taken: 0,
        sameCompany: 0,
        cantPrepare: 0,
        tooOld: 0,
        duplicate: 0,
      },
      [
        [a, "queued", "northstar", queueKey(a)],
        [b, "queued", "northstar", queueKey(b)],
      ].sort(),
    ]);
  });

  it("never queues more than the day's cap, freshest first, and leaves the rest for a later day", async () => {
    await queueBandJob(5);
    const fresh = await queueBandJob(1);
    const middle = await queueBandJob(3);
    const first = await queueReadyJobs(db, candidateId, { dailyCap: 2 });
    const again = await queueReadyJobs(db, candidateId, { dailyCap: 2 });
    expect([first, again, (await applications()).map((r) => r.jobId).sort()]).toEqual([
      {
        queued: 2,
        replayed: 0,
        capped: 1,
        missing: 0,
        taken: 0,
        sameCompany: 0,
        cantPrepare: 0,
        tooOld: 0,
        duplicate: 0,
      },
      {
        queued: 0,
        replayed: 0,
        capped: 1,
        missing: 0,
        taken: 0,
        sameCompany: 0,
        cantPrepare: 0,
        tooOld: 0,
        duplicate: 0,
      },
      [fresh, middle].sort(),
    ]);
  });

  it("queues one job per company, and none at a company already applied to (NS-354)", async () => {
    const fresh = await queueBandJob(1, true);
    await queueBandJob(2, true);
    const first = await queueReadyJobs(db, candidateId, { dailyCap: 5 });
    const again = await queueReadyJobs(db, candidateId, { dailyCap: 5 });
    expect([
      [first.queued, first.sameCompany],
      [again.queued, again.sameCompany],
      (await applications()).map((r) => r.jobId),
    ]).toEqual([[1, 1], [0, 1], [fresh]]);
  });

  it("never queues a second copy of a role already queued, and counts it (NS-409)", async () => {
    const first = await queueBandJob(1);
    const copy = await queueBandJob(2);
    await recordDuplicateSuggestion(db, { candidateId, jobIds: [first, copy], similarity: 0.95 });
    const pass = await queueReadyJobs(db, candidateId, { dailyCap: 5 });
    const again = await queueReadyJobs(db, candidateId, { dailyCap: 5 });
    expect([
      [pass.queued, pass.duplicate],
      [again.queued, again.duplicate],
      (await applications()).map((r) => r.jobId),
    ]).toEqual([[1, 1], [0, 1], [first]]);
  });

  it("leaves out a job whose posting is older than the age limit, and counts it (#794 item 31)", async () => {
    const days = (n: number) => n * 24;
    const old = await queueBandJob(days(MAX_QUEUE_AGE_DAYS + 1));
    const recent = await queueBandJob(days(MAX_QUEUE_AGE_DAYS - 1));
    const result = await queueReadyJobs(db, candidateId, { dailyCap: 5 });
    expect([
      [result.queued, result.tooOld],
      (await applications()).map((r) => r.jobId),
      (await applications()).some((r) => r.jobId === old),
    ]).toEqual([[1, 1], [recent], false]);
  });

  it("reads a job's age from its posting date before when it was first seen", async () => {
    // Seen an hour ago, but its posting says it went up two months ago.
    await queueBandJob(1, false, "greenhouse", new Date(Date.now() - 60 * 24 * 3_600_000));
    const result = await queueReadyJobs(db, candidateId, { dailyCap: 5 });
    expect([result.queued, result.tooOld]).toEqual([0, 1]);
  });

  it("never lets a too-old job at a company hold back a fresh one there", async () => {
    await queueBandJob(24 * (MAX_QUEUE_AGE_DAYS + 5), true);
    const fresh = await queueBandJob(1, true);
    const result = await queueReadyJobs(db, candidateId, { dailyCap: 5 });
    expect([
      [result.queued, result.sameCompany, result.tooOld],
      (await applications()).map((r) => r.jobId),
    ]).toEqual([[1, 0, 1], [fresh]]);
  });

  it("holds the cap at APPLY-007's 25 a day whatever the caller asks", async () => {
    for (let i = 0; i < MAX_QUEUE_DAILY_CAP + 1; i++) await queueBandJob();
    const result = await queueReadyJobs(db, candidateId, { dailyCap: 1000 });
    expect([result.queued, result.capped]).toEqual([MAX_QUEUE_DAILY_CAP, 1]);
  });

  it("refuses a cap that isn't a whole number of at least 1", async () => {
    await expect(queueReadyJobs(db, candidateId, { dailyCap: 0 })).rejects.toThrow(RangeError);
  });
});

describe("only jobs Northstar can prepare (NS-380)", () => {
  it("never spends the day's cap on a Lever job, and counts it", async () => {
    await queueBandJob(1, false, "lever");
    const greenhouse = await queueBandJob(5);
    const result = await queueReadyJobs(db, candidateId, { dailyCap: 1 });
    expect([result.queued, result.capped, result.cantPrepare, await applications()]).toEqual([
      1,
      0,
      1,
      [{ jobId: greenhouse, status: "queued" }],
    ]);
  });
});

describe("queueMayOpen (NS-322)", () => {
  it("never queues a Workday career site's page while its forms behind sign-in aren't ready", () => {
    const may = queueMayOpen();
    expect([
      ACCOUNT_WALL_FORMS_READY,
      may("https://acme.wd5.myworkdayjobs.com/careers/job/Remote/Engineer_R1"),
      may("https://careers.example.com/jobs/42"),
    ]).toEqual([false, false, true]);
  });

  it("is the rule the package exports, so the API's Jobs page binds the queue's own check", async () => {
    const index = await import("./index.js");
    expect(index.queueMayOpen).toBe(queueMayOpen);
  });

  it("queues an Oracle posting now that its whole form can be sent (NS-391 slice 4c)", () => {
    const may = queueMayOpen();
    expect(
      may("https://acme.fa.us2.oraclecloud.com/hcmUI/CandidateExperience/en/sites/CX_1/job/1001"),
    ).toBe(true);
  });

  it("still asks the caller's own check for any other page", () => {
    const may = queueMayOpen((url) => !url.includes("blocked"));
    expect([
      may("https://blocked.example.com/jobs/1"),
      may("https://ok.example.com/jobs/1"),
    ]).toEqual([false, true]);
  });
});
