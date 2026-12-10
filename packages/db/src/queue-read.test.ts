import { randomUUID } from "node:crypto";
import { ApplicationId, type ApplicationStatus, CandidateId } from "@northstar/domain";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Db } from "./db.js";
import { readDuplicatePairs, readDuplicatesOfApplied } from "./duplicate-hold-read.js";
import { searchPreference } from "./fit-schema.js";
import { PREFERENCE_DEFAULTS, saveFitScore, savePreferences } from "./fit-write.js";
import { jobDuplicateSuggestion } from "./job-embedding-schema.js";
import { dismissDuplicateSuggestion, recordDuplicateSuggestion } from "./job-embedding-write.js";
import { recordPostingCheck } from "./liveness-write.js";
import { createApplication } from "./origin-write.js";
import { profileSource } from "./profile-schema.js";
import { writeProfileImport } from "./profile-write.js";
import { removeFromQueue } from "./queue-actions-write.js";
import {
  countQueuedToday,
  MAX_QUEUE_READ,
  readCantPrepare,
  readJobsAtAppliedCompanies,
  readQueueCandidates,
  readQueuePass,
} from "./queue-read.js";
import { candidate, company, domainEvent, job, jobSource } from "./schema.js";
import { createTestDb } from "./test/pglite.js";
import { transitionApplication } from "./transition-application.js";

// The queueing rule's reads (NS-280 slice 1) on PGlite. Synthetic jobs on example.com only.

let db: Db;
let close: () => Promise<void>;
let candidateId: CandidateId;
let companyId: string;
let preferenceId: string;
let sourceId: string;

async function newCandidate(): Promise<{ candidateId: CandidateId; companyId: string }> {
  const [c] = await db.insert(candidate).values({ displayName: "Test Candidate" }).returning();
  if (!c) throw new Error("no candidate");
  const [co] = await db
    .insert(company)
    .values({ candidateId: c.id, name: "Example Corp" })
    .returning();
  if (!co) throw new Error("no company");
  return { candidateId: CandidateId.parse(c.id), companyId: co.id };
}

beforeEach(async () => {
  ({ db, close } = await createTestDb());
  ({ candidateId, companyId } = await newCandidate());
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
  await savePreferences(db, { candidateId, values: PREFERENCE_DEFAULTS, now: new Date() });
  const [pref] = await db.select({ id: searchPreference.id }).from(searchPreference);
  preferenceId = pref?.id ?? "";
});

afterEach(() => close());

// A job source Northstar can prepare from (NS-380): a Greenhouse posting with its id, unless told
// otherwise. `null` adds no source at all.
type SourceShape = { ats: string | null; url?: string; postingId?: string | null } | null;

// A job, ready unless told otherwise, first seen `hoursAgo` hours ago, with one source (a
// Greenhouse posting by default).
async function newJob(
  options: {
    status?: "ready" | "draft";
    hoursAgo?: number;
    companyId?: string;
    source?: SourceShape;
  } = {},
): Promise<string> {
  const [j] = await db
    .insert(job)
    .values({
      candidateId,
      companyId: options.companyId ?? companyId,
      title: "Backend Engineer",
      url: `https://jobs.example.com/${randomUUID()}`,
      status: options.status ?? "ready",
      firstSeenAt: new Date(Date.now() - (options.hoursAgo ?? 1) * 3_600_000),
    })
    .returning();
  if (!j) throw new Error("no job");
  const src =
    options.source === undefined ? { ats: "greenhouse", postingId: randomUUID() } : options.source;
  if (src !== null) {
    await db.insert(jobSource).values({
      candidateId,
      jobId: j.id,
      url: src.url ?? `https://boards.greenhouse.io/example/jobs/${randomUUID()}`,
      method: "ats_api",
      ats: src.ats,
      atsPostingId: src.postingId ?? null,
    });
  }
  return j.id;
}

// A score of the job in `band`, `minutesAgo` minutes ago (a distinct fingerprint per score).
async function score(jobId: string, band: "queue" | "suggest" | "skip", minutesAgo = 10) {
  await saveFitScore(db, {
    candidateId,
    now: new Date(Date.now() - minutesAgo * 60_000),
    jobId,
    preferenceId,
    preferenceVersion: 1,
    profileSourceId: sourceId,
    jobFingerprint: randomUUID().replaceAll("-", "").padEnd(64, "0"),
    score: band === "queue" ? 90 : band === "suggest" ? 70 : 20,
    band,
    reason: "ok",
    stretch: false,
    components: {},
    evidence: {},
  });
}

describe("readQueueCandidates (NS-280 slice 1)", () => {
  it("lists a ready job whose newest score is in the queue band", async () => {
    const id = await newJob();
    await score(id, "queue");
    expect(await readQueueCandidates(db, candidateId)).toEqual([id]);
  });

  it("lists the freshest job first", async () => {
    const [other] = await db
      .insert(company)
      .values({ candidateId, name: "Other Example" })
      .returning();
    const older = await newJob({ hoursAgo: 5, companyId: other?.id });
    const newer = await newJob({ hoursAgo: 1 });
    await score(older, "queue");
    await score(newer, "queue");
    expect(await readQueueCandidates(db, candidateId)).toEqual([newer, older]);
  });

  it("leaves out a job whose newer score left the queue band, and lists one whose newer score entered it", async () => {
    const left = await newJob();
    await score(left, "queue", 30);
    await score(left, "suggest", 5);
    const entered = await newJob();
    await score(entered, "skip", 30);
    await score(entered, "queue", 5);
    expect(await readQueueCandidates(db, candidateId)).toEqual([entered]);
  });

  it("leaves out a draft, a job already applied to and a closed posting", async () => {
    const draft = await newJob({ status: "draft" });
    const applied = await newJob();
    const closed = await newJob();
    for (const id of [draft, applied, closed]) await score(id, "queue");
    await createApplication(db, {
      candidateId,
      jobId: applied,
      status: "queued",
      startedBy: "outside",
      idempotencyKey: randomUUID(),
    });
    for (let i = 0; i < 2; i++) {
      await recordPostingCheck(db, {
        candidateId,
        jobId: closed,
        ats: "greenhouse",
        outcome: "closed",
      });
    }
    expect(await readQueueCandidates(db, candidateId)).toEqual([]);
  });

  it("never lists another candidate's job", async () => {
    const id = await newJob();
    await score(id, "queue");
    const other = await newCandidate();
    expect(await readQueueCandidates(db, other.candidateId)).toEqual([]);
  });

  it("reads at most MAX_QUEUE_READ jobs a pass", async () => {
    // Each at its own company, so the one-job-per-company rule (NS-354) holds none back.
    for (let i = 0; i < MAX_QUEUE_READ + 1; i++) {
      const [co] = await db
        .insert(company)
        .values({ candidateId, name: `Example ${i}` })
        .returning();
      await score(await newJob({ companyId: co?.id }), "queue");
    }
    expect((await readQueueCandidates(db, candidateId)).length).toBe(MAX_QUEUE_READ);
  });
});

describe("countQueuedToday (NS-280 slice 1)", () => {
  it("counts only applications Northstar created at queued", async () => {
    const mine = await newJob();
    const outside = await newJob();
    const scored = await newJob();
    await createApplication(db, {
      candidateId,
      jobId: mine,
      status: "queued",
      startedBy: "northstar",
      idempotencyKey: randomUUID(),
    });
    await createApplication(db, {
      candidateId,
      jobId: outside,
      status: "queued",
      startedBy: "outside",
      idempotencyKey: randomUUID(),
    });
    await createApplication(db, {
      candidateId,
      jobId: scored,
      status: "scored",
      startedBy: "northstar",
      idempotencyKey: randomUUID(),
    });
    expect(await countQueuedToday(db, candidateId)).toBe(1);
  });

  it("never counts an application Northstar queued yesterday", async () => {
    // An event from before today's UTC midnight, written straight in (only its time matters).
    const now = new Date();
    const yesterday = new Date(
      Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()) - 3_600_000,
    );
    await db.insert(domainEvent).values({
      id: randomUUID(),
      candidateId,
      aggregate: `application:${randomUUID()}`,
      type: "application.created",
      actor: "system",
      reason: "",
      inputsSummary: "",
      payload: { to: "queued", jobId: randomUUID(), startedBy: "northstar" },
      links: [],
      traceId: null,
      idempotencyKey: randomUUID(),
      occurredAt: yesterday,
    });
    expect(await countQueuedToday(db, candidateId)).toBe(0);
  });
});

describe("jobs at a company Paul already applied to (NS-354)", () => {
  // An application to `jobId`, queued, as another path would make it.
  async function applyTo(jobId: string): Promise<string> {
    const r = await createApplication(db, {
      candidateId,
      jobId,
      status: "queued",
      startedBy: "outside",
      idempotencyKey: randomUUID(),
    });
    if (!r.ok) throw new Error("no application");
    return r.value.applicationId;
  }

  it("leaves out a queue-band job at a company with an open application, and marks it", async () => {
    const appliedTo = await newJob();
    const sameCompany = await newJob();
    await score(sameCompany, "queue");
    await applyTo(appliedTo);
    expect([
      await readQueueCandidates(db, candidateId),
      [...(await readJobsAtAppliedCompanies(db, candidateId))],
    ]).toEqual([[], [sameCompany]]);
  });

  it("queues it again once that application is closed", async () => {
    const appliedTo = await newJob();
    const sameCompany = await newJob();
    await score(sameCompany, "queue");
    const applicationId = await applyTo(appliedTo);
    const moved = await transitionApplication(db, {
      candidateId,
      applicationId: ApplicationId.parse(applicationId),
      from: "queued",
      to: "withdrawn",
      actor: "user",
      reason: "Withdrawn",
      inputsSummary: "",
      links: [],
      idempotencyKey: randomUUID(),
    });
    expect([moved.ok, await readQueueCandidates(db, candidateId)]).toEqual([true, [sameCompany]]);
  });

  it("frees the company once Paul removes that job from his queue (NS-417)", async () => {
    const removed = await newJob();
    const sameCompany = await newJob();
    await score(sameCompany, "queue");
    const applicationId = await applyTo(removed);
    const before = [...(await readJobsAtAppliedCompanies(db, candidateId))];
    const result = await removeFromQueue(db, candidateId, applicationId);
    expect([
      before,
      result.ok,
      [...(await readJobsAtAppliedCompanies(db, candidateId))],
      await readQueueCandidates(db, candidateId),
    ]).toEqual([[sameCompany], true, [], [sameCompany]]);
  });

  it("lists only the freshest of two new jobs at one company", async () => {
    const older = await newJob({ hoursAgo: 5 });
    const newer = await newJob({ hoursAgo: 1 });
    await score(older, "queue");
    await score(newer, "queue");
    expect(await readQueueCandidates(db, candidateId)).toEqual([newer]);
  });

  it("still queues a job at another company", async () => {
    const [other] = await db
      .insert(company)
      .values({ candidateId, name: "Other Example" })
      .returning();
    const appliedTo = await newJob();
    const elsewhere = await newJob({ companyId: other?.id });
    await score(elsewhere, "queue");
    await applyTo(appliedTo);
    expect(await readQueueCandidates(db, candidateId)).toEqual([elsewhere]);
  });
});

describe("only jobs Northstar can prepare (NS-380)", () => {
  it("leaves out a queue-band Lever job and counts it", async () => {
    const lever = await newJob({
      source: { ats: "lever", url: "https://jobs.lever.co/example/abc", postingId: "abc" },
    });
    await score(lever, "queue");
    expect(await readQueuePass(db, candidateId)).toEqual({
      jobIds: [],
      sameCompany: 0,
      cantPrepare: 1,
      tooOld: 0,
      duplicate: 0,
    });
  });

  it("leaves out a job with no source, and a Greenhouse source without its posting id", async () => {
    const none = await newJob({ source: null });
    const noId = await newJob({ source: { ats: "greenhouse", postingId: null } });
    await score(none, "queue");
    await score(noId, "queue");
    expect((await readQueuePass(db, candidateId)).cantPrepare).toBe(2);
  });

  it("keeps a job with no job site whose page the filler may open", async () => {
    const page = await newJob({
      source: { ats: null, url: "https://careers.example.com/jobs/7", postingId: null },
    });
    await score(page, "queue");
    expect(await readQueueCandidates(db, candidateId)).toEqual([page]);
  });

  it("never lets a job it can't prepare hold back a preparable one at the same company", async () => {
    const workday = await newJob({
      hoursAgo: 1,
      source: {
        ats: "workday",
        url: "https://example.wd1.myworkdayjobs.com/site/job/1",
        postingId: "1",
      },
    });
    const greenhouse = await newJob({ hoursAgo: 5 });
    await score(workday, "queue");
    await score(greenhouse, "queue");
    expect(await readQueuePass(db, candidateId)).toEqual({
      jobIds: [greenhouse],
      sameCompany: 0,
      cantPrepare: 1,
      tooOld: 0,
      duplicate: 0,
    });
  });

  it("leaves out a no-ATS job whose only page the caller may not open", async () => {
    const page = await newJob({
      source: { ats: null, url: "https://signin.example.org/jobs/7", postingId: null },
    });
    await score(page, "queue");
    const mayOpen = (url: string) => !url.startsWith("https://signin.example.org/");
    expect(await readQueuePass(db, candidateId, { mayOpen })).toEqual({
      jobIds: [],
      sameCompany: 0,
      cantPrepare: 1,
      tooOld: 0,
      duplicate: 0,
    });
  });

  it("keeps a job Paul applies to himself, even where the caller may not open it (NS-393)", async () => {
    const google = await newJob({
      source: {
        ats: null,
        url: "https://www.google.com/about/careers/applications/jobs/results/1-engineer/",
        postingId: null,
      },
    });
    await score(google, "queue");
    expect(await readQueuePass(db, candidateId, { mayOpen: () => false })).toEqual({
      jobIds: [google],
      sameCompany: 0,
      cantPrepare: 0,
      tooOld: 0,
      duplicate: 0,
    });
  });

  it("names the jobs no package can be built for, by the queue's own rule (NS-374 finding 6)", async () => {
    const lever = await newJob({ source: { ats: "lever", postingId: "x" } });
    const greenhouse = await newJob();
    const page = await newJob({
      source: { ats: null, url: "https://signin.example.org/jobs/7", postingId: null },
    });
    const mayOpen = (url: string) => !url.startsWith("https://signin.example.org/");
    const named = await readCantPrepare(db, candidateId, [lever, greenhouse, page], { mayOpen });
    expect([named.has(lever), named.has(greenhouse), named.has(page)]).toEqual([true, false, true]);
  });

  it("never counts a job outside the queue band", async () => {
    const lever = await newJob({ source: { ats: "lever", postingId: "x" } });
    await score(lever, "suggest");
    expect((await readQueuePass(db, candidateId)).cantPrepare).toBe(0);
  });
});

describe("a maximum age for the queue (#794 item 31)", () => {
  const DAY = 24;
  it("leaves out a job first seen longer ago than the limit, and counts it", async () => {
    const stale = await newJob({ hoursAgo: 40 * DAY });
    const fresh = await newJob({ hoursAgo: 2 });
    await score(stale, "queue");
    await score(fresh, "queue");
    expect(await readQueuePass(db, candidateId, { maxAgeDays: 30 })).toEqual({
      jobIds: [fresh],
      sameCompany: 0,
      cantPrepare: 0,
      tooOld: 1,
      duplicate: 0,
    });
  });

  it("treats no job as too old when no limit is given", async () => {
    const stale = await newJob({ hoursAgo: 400 * DAY });
    await score(stale, "queue");
    expect((await readQueuePass(db, candidateId)).tooOld).toBe(0);
  });

  it("refuses a limit that isn't a whole number of at least 1", async () => {
    await expect(readQueuePass(db, candidateId, { maxAgeDays: 0 })).rejects.toThrow(RangeError);
    await expect(readQueuePass(db, candidateId, { maxAgeDays: 1.5 })).rejects.toThrow(RangeError);
  });
});

describe("duplicates of a job Paul already applied to (NS-409)", () => {
  // A second company, so the NS-354 company rule never hides what this rule does.
  async function otherCompany(): Promise<string> {
    const [co] = await db
      .insert(company)
      .values({ candidateId, name: "Example Corp Inc" })
      .returning();
    if (!co) throw new Error("no company");
    return co.id;
  }

  async function applyTo(jobId: string): Promise<string> {
    const r = await createApplication(db, {
      candidateId,
      jobId,
      status: "queued",
      startedBy: "outside",
      idempotencyKey: randomUUID(),
    });
    if (!r.ok) throw new Error("no application");
    return r.value.applicationId;
  }

  async function suggest(a: string, b: string): Promise<string> {
    await recordDuplicateSuggestion(db, { candidateId, jobIds: [a, b], similarity: 0.93 });
    const [row] = await db
      .select({ id: jobDuplicateSuggestion.id })
      .from(jobDuplicateSuggestion)
      .where(eq(jobDuplicateSuggestion.candidateId, candidateId));
    if (!row) throw new Error("no suggestion");
    return row.id;
  }

  it("leaves out a queue-band job suggested as the same role as one applied to, and counts it", async () => {
    const appliedTo = await newJob();
    const copy = await newJob({ companyId: await otherCompany() });
    await score(copy, "queue");
    const applicationId = await applyTo(appliedTo);
    await suggest(appliedTo, copy);
    const pass = await readQueuePass(db, candidateId);
    expect([pass.jobIds, pass.duplicate, pass.sameCompany]).toEqual([[], 1, 0]);
    expect([...(await readDuplicatesOfApplied(db, candidateId))]).toEqual([
      [copy, { jobId: appliedTo, applicationId }],
    ]);
  });

  it("queues it again once Paul says the pair isn't the same job", async () => {
    const appliedTo = await newJob();
    const copy = await newJob({ companyId: await otherCompany() });
    await score(copy, "queue");
    await applyTo(appliedTo);
    const suggestionId = await suggest(appliedTo, copy);
    const dismissed = await dismissDuplicateSuggestion(db, { candidateId, suggestionId });
    expect([dismissed.ok, (await readQueuePass(db, candidateId)).jobIds]).toEqual([true, [copy]]);
  });

  it("queues it again once the other application is closed", async () => {
    const appliedTo = await newJob();
    const copy = await newJob({ companyId: await otherCompany() });
    await score(copy, "queue");
    const applicationId = await applyTo(appliedTo);
    await suggest(appliedTo, copy);
    const moved = await transitionApplication(db, {
      candidateId,
      applicationId: ApplicationId.parse(applicationId),
      from: "queued",
      to: "withdrawn",
      actor: "user",
      reason: "Withdrawn",
      inputsSummary: "",
      links: [],
      idempotencyKey: randomUUID(),
    });
    expect([moved.ok, (await readQueuePass(db, candidateId)).jobIds]).toEqual([true, [copy]]);
  });

  it("queues only the freshest of a pair when neither was applied to yet", async () => {
    const older = await newJob({ hoursAgo: 5 });
    const newer = await newJob({ hoursAgo: 1, companyId: await otherCompany() });
    await score(older, "queue");
    await score(newer, "queue");
    await suggest(older, newer);
    const pass = await readQueuePass(db, candidateId);
    expect([
      pass.jobIds,
      pass.duplicate,
      (await readDuplicatesOfApplied(db, candidateId)).size,
    ]).toEqual([[newer], 1, 0]);
  });

  it("never reads another candidate's suggestion", async () => {
    const appliedTo = await newJob();
    const copy = await newJob({ companyId: await otherCompany() });
    await score(copy, "queue");
    await applyTo(appliedTo);
    await suggest(appliedTo, copy);
    const other = await newCandidate();
    expect([
      await readDuplicatePairs(db, other.candidateId),
      (await readDuplicatesOfApplied(db, other.candidateId)).size,
    ]).toEqual([[], 0]);
  });

  // Moves an application from queued to `to` through the state machine's own steps.
  async function move(applicationId: string, path: readonly ApplicationStatus[]): Promise<void> {
    for (let i = 1; i < path.length; i += 1) {
      const moved = await transitionApplication(db, {
        candidateId,
        applicationId: ApplicationId.parse(applicationId),
        from: path[i - 1] as ApplicationStatus,
        to: path[i] as ApplicationStatus,
        actor: "system",
        reason: "Moved",
        inputsSummary: "",
        links: [],
        idempotencyKey: randomUUID(),
        ...(path[i] === "submitted" ? { submittedVia: "approved" as const } : {}),
      });
      if (!moved.ok) throw new Error(`no move to ${path[i]}`);
    }
  }

  it("names the newest application when a job pairs with several, whatever order the pairs were stored in", async () => {
    const copy = await newJob({ companyId: await otherCompany() });
    const first = await newJob();
    const second = await newJob();
    await applyTo(first);
    const newer = await applyTo(second);
    // The older application's pair is stored first, so reading in stored order would name it.
    await suggest(first, copy);
    await suggest(second, copy);
    expect((await readDuplicatesOfApplied(db, candidateId)).get(copy)).toEqual({
      jobId: second,
      applicationId: newer,
    });
  });

  it("names the older application when the newer one was withdrawn", async () => {
    const copy = await newJob({ companyId: await otherCompany() });
    const first = await newJob();
    const second = await newJob();
    const older = await applyTo(first);
    const newer = await applyTo(second);
    await suggest(first, copy);
    await suggest(second, copy);
    await move(newer, ["queued", "withdrawn"]);
    expect((await readDuplicatesOfApplied(db, candidateId)).get(copy)).toEqual({
      jobId: first,
      applicationId: older,
    });
  });

  it("still holds a duplicate while the other application is ghosted, since a late reply revives it", async () => {
    const appliedTo = await newJob();
    const copy = await newJob({ companyId: await otherCompany() });
    await score(copy, "queue");
    const applicationId = await applyTo(appliedTo);
    await suggest(appliedTo, copy);
    await move(applicationId, [
      "queued",
      "package_ready",
      "awaiting_approval",
      "submitting",
      "submitted",
      "ghosted",
    ]);
    const pass = await readQueuePass(db, candidateId);
    expect([pass.jobIds, pass.duplicate]).toEqual([[], 1]);
  });

  it("queues it again once the other application is rejected", async () => {
    const appliedTo = await newJob();
    const copy = await newJob({ companyId: await otherCompany() });
    await score(copy, "queue");
    const applicationId = await applyTo(appliedTo);
    await suggest(appliedTo, copy);
    await move(applicationId, [
      "queued",
      "package_ready",
      "awaiting_approval",
      "submitting",
      "submitted",
      "rejected",
    ]);
    expect((await readQueuePass(db, candidateId)).jobIds).toEqual([copy]);
  });
});
