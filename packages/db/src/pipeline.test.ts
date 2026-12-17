import { randomUUID } from "node:crypto";
import { ApplicationId, CandidateId } from "@northstar/domain";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Db } from "./db.js";
import {
  listApplications,
  readApplicationSkipReasons,
  readApplicationTimeline,
} from "./pipeline-read.js";
import { application, domainEvent, job, jobSource } from "./schema.js";
import { createTestDb, seedApplication } from "./test/pglite.js";
import { transitionApplication } from "./transition-application.js";

// The pipeline board and application timeline reads (NS-168), on PGlite. Synthetic jobs only.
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

afterEach(async () => {
  await close();
});

const move = (id: string, from: "queued" | "package_ready", to: "package_ready" | "withdrawn") =>
  transitionApplication(db, {
    candidateId,
    applicationId: ApplicationId.parse(id),
    from,
    to,
    actor: "agent:pipeline",
    reason: "",
    inputsSummary: "",
    links: [],
    idempotencyKey: randomUUID(),
  });

// A second application for the same candidate, on a draft job with no title.
async function secondApplication(): Promise<string> {
  const [j] = await db
    .insert(job)
    .values({
      candidateId,
      companyId: null,
      title: null,
      url: "https://jobs.example.com/draft",
      status: "draft",
      missingFields: ["title", "company"],
    })
    .returning();
  if (!j) throw new Error("no job");
  const [a] = await db
    .insert(application)
    .values({ candidateId, jobId: j.id, status: "discovered" })
    .returning();
  if (!a) throw new Error("no application");
  return a.id;
}

// An event about this application from another aggregate (a handoff, say), naming it in the payload.
async function eventNaming(id: string, type: string, owner: string = candidateId): Promise<void> {
  await db.insert(domainEvent).values({
    id: randomUUID(),
    candidateId: owner,
    aggregate: `apply_handoff:${randomUUID()}`,
    type,
    actor: "agent:apply",
    reason: "",
    inputsSummary: "",
    payload: { applicationId: id, ats: "greenhouse", reason: "captcha" },
    links: [],
    traceId: null,
    idempotencyKey: randomUUID(),
    occurredAt: new Date(),
  });
}

describe("an application's job (NS-405)", () => {
  it("gives each listed application and the timeline the job it is for", async () => {
    const listed = (await listApplications(db, candidateId)).map((a) => a.jobId);
    const timeline = await readApplicationTimeline(db, candidateId, applicationId);
    expect([listed, timeline?.application.jobId]).toEqual([[jobId], jobId]);
  });
});

describe("listApplications", () => {
  it("keeps the submission event time after confirmation on both views", async () => {
    const submittedAt = new Date("2026-01-02T12:34:56Z");
    await db
      .update(application)
      .set({ status: "confirmed" })
      .where(eq(application.id, applicationId));
    await db.insert(domainEvent).values({
      id: randomUUID(),
      candidateId,
      aggregate: `application:${applicationId}`,
      type: "application.submitted",
      actor: "agent:apply",
      reason: "",
      inputsSummary: "",
      payload: { from: "submitting", to: "submitted" },
      links: [],
      traceId: null,
      idempotencyKey: randomUUID(),
      occurredAt: submittedAt,
    });
    expect((await listApplications(db, candidateId))[0]?.submittedAt).toEqual(submittedAt);
    expect(
      (await readApplicationTimeline(db, candidateId, applicationId))?.application.submittedAt,
    ).toEqual(submittedAt);
  });

  it("lists the candidate's applications with title, company and status, newest change first", async () => {
    const second = await secondApplication();
    await move(applicationId, "queued", "package_ready");
    const list = await listApplications(db, candidateId);
    expect(list.map((a) => [a.applicationId, a.status, a.jobTitle, a.company])).toEqual([
      [applicationId, "package_ready", "Backend Engineer", "Example Corp"],
      [second, "discovered", null, null],
    ]);
  });

  it("never lists another candidate's applications", async () => {
    const other = await seedApplication(db, "queued");
    const list = await listApplications(db, candidateId);
    expect(list.map((a) => a.applicationId)).toEqual([applicationId]);
    expect(list.map((a) => a.applicationId)).not.toContain(other.applicationId);
  });
});

describe("readApplicationTimeline", () => {
  it("returns the job's posting link on its application timeline", async () => {
    const timeline = await readApplicationTimeline(db, candidateId, applicationId);
    expect(timeline?.postingUrl).toBe("https://jobs.example.com/backend-engineer");
  });

  it("links an existing Ashby overview to its own application tab", async () => {
    const postingId = "7d2e9f30-aaaa-4bbb-8ccc-ddddeeeeffff";
    const overview = `https://jobs.ashbyhq.com/globex/${postingId}`;
    await db.update(job).set({ url: overview }).where(eq(job.id, jobId));
    await db.insert(jobSource).values({
      candidateId,
      jobId,
      url: overview,
      method: "ats_api",
      ats: "ashby",
      atsPostingId: postingId,
    });
    const timeline = await readApplicationTimeline(db, candidateId, applicationId);
    expect(timeline?.postingUrl).toBe(`${overview}/application`);
  });

  it("names no by-hand posting for an ordinary job", async () => {
    expect((await readApplicationTimeline(db, candidateId, applicationId))?.byHandUrl).toBeNull();
  });

  it("names the Google careers source, not the job's own link, for a job Paul applies to himself (NS-393)", async () => {
    const [app] = await db
      .select({ jobId: application.jobId })
      .from(application)
      .where(eq(application.id, applicationId));
    const google = "https://www.google.com/about/careers/applications/jobs/results/1-engineer/";
    await db.insert(jobSource).values([
      {
        candidateId,
        jobId: app?.jobId ?? "",
        url: "https://feeds.example.com/item/9",
        method: "jsonld",
        ats: null,
        atsPostingId: null,
      },
      {
        candidateId,
        jobId: app?.jobId ?? "",
        url: google,
        method: "jsonld",
        ats: null,
        atsPostingId: null,
      },
    ]);
    const timeline = await readApplicationTimeline(db, candidateId, applicationId);
    expect([timeline?.postingUrl, timeline?.byHandUrl]).toEqual([
      "https://jobs.example.com/backend-engineer",
      google,
    ]);
  });

  it("collects the application's own events and events naming it, oldest first, as feed lines", async () => {
    await move(applicationId, "queued", "package_ready");
    await eventNaming(applicationId, "apply_submission.needs_human");
    const timeline = await readApplicationTimeline(db, candidateId, applicationId);
    expect(timeline?.application.jobTitle).toBe("Backend Engineer");
    expect(timeline?.items.map((i) => [i.type, i.line])).toEqual([
      ["application.package_ready", "Prepared the application"],
      ["apply_submission.needs_human", "Finish it yourself: a check that you're a person"],
    ]);
  });

  // NS-432: one line per stop. The handoff's opening repeats the submission's stop line.
  it("leaves out the handoff's own opening line, which repeats the stop", async () => {
    await eventNaming(applicationId, "apply_submission.needs_human");
    await eventNaming(applicationId, "handoff.opened");
    const timeline = await readApplicationTimeline(db, candidateId, applicationId);
    expect(timeline?.items.map((i) => i.type)).toEqual(["apply_submission.needs_human"]);
  });

  it("leaves out another application's events", async () => {
    const second = await secondApplication();
    await eventNaming(second, "apply_submission.needs_human");
    const timeline = await readApplicationTimeline(db, candidateId, applicationId);
    expect(timeline?.items).toEqual([]);
  });

  it("leaves out another candidate's event even when its payload names this application", async () => {
    const other = await seedApplication(db, "queued");
    await eventNaming(applicationId, "apply_submission.needs_human", other.candidateId);
    const timeline = await readApplicationTimeline(db, candidateId, applicationId);
    expect(timeline?.items).toEqual([]);
  });

  it("reads another candidate's application, or an unknown id, as not found", async () => {
    const other = await seedApplication(db, "queued");
    expect(await readApplicationTimeline(db, candidateId, other.applicationId)).toBeNull();
    expect(await readApplicationTimeline(db, candidateId, randomUUID())).toBeNull();
  });

  it("reads captcha skip reasons for withdrawn applications only for this candidate", async () => {
    const second = await secondApplication();
    const other = await seedApplication(db, "queued");
    await transitionApplication(db, {
      candidateId,
      applicationId: ApplicationId.parse(applicationId),
      from: "queued",
      to: "withdrawn",
      actor: "agent:apply",
      reason: "",
      inputsSummary: "",
      links: [],
      idempotencyKey: `skip:${applicationId}`,
      reasonCode: "captcha_skipped",
    });
    await transitionApplication(db, {
      candidateId,
      applicationId: ApplicationId.parse(second),
      from: "queued",
      to: "withdrawn",
      actor: "user",
      reason: "",
      inputsSummary: "",
      links: [],
      idempotencyKey: `remove:${second}`,
      reasonCode: "removed_by_you",
    });
    const reasons = await readApplicationSkipReasons(db, candidateId, [
      applicationId,
      second,
      other.applicationId,
    ]);
    expect([...reasons.entries()]).toEqual([[applicationId, "captcha"]]);
  });
});
