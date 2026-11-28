import { randomUUID } from "node:crypto";
import { ApplicationId, CandidateId } from "@northstar/domain";
import { and, eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Db } from "./db.js";
import { recordPostingCheck } from "./liveness-write.js";
import { createApplication } from "./origin-write.js";
import { countQueuedToday } from "./queue-read.js";
import { queueJobForUser, readJobApplications } from "./queue-write.js";
import { application, candidate, company, domainEvent, job } from "./schema.js";
import { createTestDb } from "./test/pglite.js";
import { transitionApplication } from "./transition-application.js";

// Paul's own "Queue it" (NS-293) on PGlite. Synthetic jobs on example.com only.

let db: Db;
let close: () => Promise<void>;
let candidateId: CandidateId;
let companyId: string;

beforeEach(async () => {
  ({ db, close } = await createTestDb());
  const [c] = await db.insert(candidate).values({ displayName: "Test Candidate" }).returning();
  if (!c) throw new Error("no candidate");
  candidateId = CandidateId.parse(c.id);
  const [co] = await db.insert(company).values({ candidateId, name: "Example Corp" }).returning();
  if (!co) throw new Error("no company");
  companyId = co.id;
});

afterEach(() => close());

async function newJob(status: "ready" | "draft" = "ready", owner = candidateId): Promise<string> {
  const [j] = await db
    .insert(job)
    .values({
      candidateId: owner,
      companyId: owner === candidateId ? companyId : null,
      title: status === "ready" ? "Backend Engineer" : null,
      url: `https://jobs.example.com/${randomUUID()}`,
      status,
    })
    .returning();
  if (!j) throw new Error("no job");
  return j.id;
}

const createdEvents = (jobId: string) =>
  db
    .select({
      actor: domainEvent.actor,
      payload: domainEvent.payload,
      key: domainEvent.idempotencyKey,
    })
    .from(domainEvent)
    .where(
      and(eq(domainEvent.candidateId, candidateId), eq(domainEvent.type, "application.created")),
    )
    .then((rows) => rows.filter((r) => r.payload.jobId === jobId));

describe("queueJobForUser (NS-293)", () => {
  it("creates a queued application started by Northstar and recorded as Paul's", async () => {
    const jobId = await newJob();
    const r = await queueJobForUser(db, candidateId, jobId);
    if (!r.ok) throw new Error(r.error.kind);
    expect(r.value.replayed).toBe(false);
    const [app] = await db
      .select()
      .from(application)
      .where(eq(application.id, r.value.applicationId));
    expect(app?.status).toBe("queued");
    expect(await createdEvents(jobId)).toEqual([
      {
        actor: "user",
        payload: { to: "queued", jobId, startedBy: "northstar" },
        key: `job:${jobId}:queue`,
      },
    ]);
  });

  it("refuses a job that isn't the candidate's", async () => {
    const [other] = await db.insert(candidate).values({ displayName: "Other" }).returning();
    if (!other) throw new Error("no candidate");
    const jobId = await newJob("draft", CandidateId.parse(other.id));
    expect(await queueJobForUser(db, candidateId, jobId)).toEqual({
      ok: false,
      error: { kind: "JobNotFound" },
    });
  });

  it("refuses a draft job", async () => {
    const jobId = await newJob("draft");
    expect(await queueJobForUser(db, candidateId, jobId)).toEqual({
      ok: false,
      error: { kind: "JobNotReady" },
    });
  });

  it("refuses a job whose posting closed", async () => {
    const jobId = await newJob();
    for (let i = 0; i < 2; i++) {
      await recordPostingCheck(db, { candidateId, jobId, ats: "greenhouse", outcome: "closed" });
    }
    expect(await queueJobForUser(db, candidateId, jobId)).toEqual({
      ok: false,
      error: { kind: "PostingClosed" },
    });
  });

  it("refuses a job that already has an open application, naming it", async () => {
    const jobId = await newJob();
    const first = await queueJobForUser(db, candidateId, jobId);
    if (!first.ok) throw new Error(first.error.kind);
    expect(await queueJobForUser(db, candidateId, jobId)).toEqual({
      ok: false,
      error: { kind: "AlreadyApplied", applicationId: first.value.applicationId, open: true },
    });
  });

  it("refuses a job whose one application already finished, saying it isn't open", async () => {
    const jobId = await newJob();
    const first = await queueJobForUser(db, candidateId, jobId);
    if (!first.ok) throw new Error(first.error.kind);
    await transitionApplication(db, {
      candidateId,
      applicationId: ApplicationId.parse(first.value.applicationId),
      from: "queued",
      to: "withdrawn",
      actor: "user",
      reason: "",
      inputsSummary: "",
      links: [],
      idempotencyKey: randomUUID(),
    });
    expect(await queueJobForUser(db, candidateId, jobId)).toEqual({
      ok: false,
      error: { kind: "AlreadyApplied", applicationId: first.value.applicationId, open: false },
    });
  });

  it("queuing twice at once makes one application", async () => {
    const jobId = await newJob();
    const results = await Promise.all([
      queueJobForUser(db, candidateId, jobId),
      queueJobForUser(db, candidateId, jobId),
    ]);
    const ids = new Set(
      results.map((r) => {
        if (r.ok) return r.value.applicationId;
        return r.error.kind === "AlreadyApplied" ? r.error.applicationId : r.error.kind;
      }),
    );
    expect(ids.size).toBe(1);
    expect((await createdEvents(jobId)).length).toBe(1);
  });

  it("answers with the application another path made at the same moment under another key", async () => {
    const jobId = await newJob();
    let other = "";
    // The other path's insert lands between Paul's check and his insert.
    const racing = new Proxy(db, {
      get(target, prop, receiver) {
        if (prop !== "transaction") return Reflect.get(target, prop, receiver);
        return async (...args: Parameters<Db["transaction"]>) => {
          if (other === "") {
            const made = await createApplication(target, {
              candidateId,
              jobId,
              status: "queued",
              startedBy: "outside",
              idempotencyKey: randomUUID(),
            });
            if (!made.ok) throw new Error(made.error.kind);
            other = made.value.applicationId;
          }
          return target.transaction(...args);
        };
      },
    });
    const r = await queueJobForUser(racing, candidateId, jobId);
    expect(r).toEqual({
      ok: false,
      error: { kind: "AlreadyApplied", applicationId: other, open: true },
    });
  });

  it("shares the queueing rule's key, so the rule replays Paul's application instead of making a second", async () => {
    const jobId = await newJob();
    const paul = await queueJobForUser(db, candidateId, jobId);
    if (!paul.ok) throw new Error(paul.error.kind);
    const rule = await createApplication(db, {
      candidateId,
      jobId,
      status: "queued",
      startedBy: "northstar",
      idempotencyKey: `job:${jobId}:queue`,
    });
    expect(rule).toEqual({
      ok: true,
      value: { applicationId: paul.value.applicationId, replayed: true },
    });
  });

  it("leaves Paul's choices out of the queueing rule's daily count", async () => {
    await queueJobForUser(db, candidateId, await newJob());
    expect(await countQueuedToday(db, candidateId)).toBe(0);
  });
});

describe("readJobApplications (NS-293)", () => {
  it("gives each job's application with whether it is still open", async () => {
    const queued = await newJob();
    const done = await newJob();
    await newJob();
    const a = await queueJobForUser(db, candidateId, queued);
    const b = await queueJobForUser(db, candidateId, done);
    if (!a.ok || !b.ok) throw new Error("not queued");
    await transitionApplication(db, {
      candidateId,
      applicationId: ApplicationId.parse(b.value.applicationId),
      from: "queued",
      to: "withdrawn",
      actor: "user",
      reason: "",
      inputsSummary: "",
      links: [],
      idempotencyKey: randomUUID(),
    });
    const rows = await readJobApplications(db, candidateId);
    expect(rows.sort((x, y) => (x.open === y.open ? 0 : x.open ? -1 : 1))).toEqual([
      { jobId: queued, applicationId: a.value.applicationId, open: true },
      { jobId: done, applicationId: b.value.applicationId, open: false },
    ]);
  });
});
