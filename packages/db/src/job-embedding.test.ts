import { CandidateId } from "@northstar/domain";
import { eq, sql } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Db } from "./db.js";
import {
  readDuplicateContext,
  readDuplicatePairs,
  readDuplicatesOfApplied,
} from "./duplicate-hold-read.js";
import {
  jobDuplicateConfirmation,
  jobDuplicateDismissal,
  jobDuplicateSuggestion,
  jobEmbedding,
} from "./job-embedding-schema.js";
import {
  confirmDuplicateSuggestion,
  DUPLICATE_DISMISSED_REASON,
  DUPLICATE_SUGGESTED_REASON,
  dismissDuplicateSuggestion,
  findSimilarJobs,
  listDuplicateSuggestions,
  readEmbeddableJobs,
  readEmbeddingHashes,
  recordDuplicateSuggestion,
  saveJobEmbedding,
} from "./job-embedding-write.js";
import { postingCheck } from "./liveness-schema.js";
import { putBackInQueue, readPutBackable, removeFromQueue } from "./queue-actions-write.js";
import { queueJobForUser } from "./queue-write.js";
import { application, domainEvent, job } from "./schema.js";
import { createTestDb, seedApplication, sqlState } from "./test/pglite.js";

// Job embeddings and duplicate suggestions (NS-129 slice 2). Synthetic jobs and made-up vectors.

const RESTRICT_VIOLATION = "23001";
const CHECK_VIOLATION = "23514";
const FOREIGN_KEY_VIOLATION = "23503";

let db: Db;
let close: () => Promise<void>;
let candidateId: CandidateId;
let companyId: string;
let jobId: string;

beforeEach(async () => {
  ({ db, close } = await createTestDb());
  const seeded = await seedApplication(db, "queued");
  candidateId = CandidateId.parse(seeded.candidateId);
  companyId = seeded.companyId;
  jobId = seeded.jobId;
});

afterEach(async () => {
  await close();
});

// A 512-number vector pointing mostly along one axis, with a little of a second: two vectors on
// the same axis are alike, on different axes they're not.
function vec(axis: number, tilt = 0): number[] {
  const v = new Array(512).fill(0);
  v[axis] = 1;
  v[(axis + 1) % 512] = tilt;
  return v;
}
const sha = (c: string) => c.repeat(64);

async function addJob(title: string): Promise<string> {
  const [row] = await db
    .insert(job)
    .values({
      candidateId,
      companyId,
      title,
      url: `https://jobs.example.com/${encodeURIComponent(title)}`,
    })
    .returning({ id: job.id });
  if (!row) throw new Error("no job");
  return row.id;
}

const save = (id: string, embedding: number[], textSha256 = sha("a")) =>
  saveJobEmbedding(db, { candidateId, jobId: id, textSha256, embedding });

// Two closed answers in a row close a posting (NS-173).
async function closePosting(id: string): Promise<void> {
  for (const at of ["2026-11-01T00:00:00Z", "2026-11-02T00:00:00Z"]) {
    await db
      .insert(postingCheck)
      .values({ candidateId, jobId: id, outcome: "closed", checkedAt: new Date(at) });
  }
}

describe("saveJobEmbedding (NS-129)", () => {
  it("stores a ready job's vector once per text", async () => {
    expect(await save(jobId, vec(0))).toEqual({ ok: true, value: { status: "stored" } });
    expect(await save(jobId, vec(0))).toEqual({ ok: true, value: { status: "unchanged" } });
    expect(await db.select().from(jobEmbedding)).toHaveLength(1);
  });

  it("stores a new row when the job's text changed, and the newest one is current", async () => {
    await save(jobId, vec(0), sha("a"));
    await save(jobId, vec(1), sha("b"));
    expect(await readEmbeddingHashes(db, candidateId, [jobId])).toEqual(
      new Map([[jobId, sha("b")]]),
    );
  });

  it("stores a text the job held before again, so the newest row is always its text now", async () => {
    expect([
      await save(jobId, vec(0), sha("a")),
      await save(jobId, vec(1), sha("b")),
      await save(jobId, vec(0), sha("a")),
    ]).toEqual([
      { ok: true, value: { status: "stored" } },
      { ok: true, value: { status: "stored" } },
      { ok: true, value: { status: "stored" } },
    ]);
    expect(await readEmbeddingHashes(db, candidateId, [jobId])).toEqual(
      new Map([[jobId, sha("a")]]),
    );
  });

  it("refuses a zero vector, which has no direction to compare", async () => {
    expect(await save(jobId, new Array(512).fill(0))).toEqual({
      ok: false,
      error: { kind: "InvalidEmbedding", field: "embedding" },
    });
  });

  it("refuses a vector of the wrong size, a non-finite number or a bad hash", async () => {
    expect([
      await save(jobId, [0.1, 0.2]),
      await save(jobId, [...vec(0).slice(1), Number.NaN]),
      await save(jobId, vec(0), "not-a-hash"),
    ]).toEqual([
      { ok: false, error: { kind: "InvalidEmbedding", field: "embedding" } },
      { ok: false, error: { kind: "InvalidEmbedding", field: "embedding" } },
      { ok: false, error: { kind: "InvalidEmbedding", field: "textSha256" } },
    ]);
  });

  it("refuses a draft job or another candidate's job", async () => {
    const draft = await addJob("Draft Role");
    await db
      .update(job)
      .set({ status: "draft", title: null, missingFields: ["title"] })
      .where(eq(job.id, draft));
    const other = await seedApplication(db, "queued");
    expect([await save(draft, vec(0)), await save(other.jobId, vec(0))]).toEqual([
      { ok: false, error: { kind: "JobNotReady" } },
      { ok: false, error: { kind: "JobNotReady" } },
    ]);
  });

  it("writes no domain event: a vector says nothing to Paul", async () => {
    await save(jobId, vec(0));
    expect(await db.select().from(domainEvent).where(eq(domainEvent.type, "job.embedded"))).toEqual(
      [],
    );
  });
});

describe("readEmbeddingHashes (NS-129)", () => {
  it("leaves out jobs with no vector", async () => {
    const other = await addJob("Data Engineer");
    await save(jobId, vec(0));
    expect(await readEmbeddingHashes(db, candidateId, [jobId, other])).toEqual(
      new Map([[jobId, sha("a")]]),
    );
  });
});

describe("findSimilarJobs (NS-129)", () => {
  it("gives the other jobs at least the threshold alike, most alike first", async () => {
    const near = await addJob("Backend Engineer II");
    const nearer = await addJob("Backend Engineer, Platform");
    const far = await addJob("Product Designer");
    await save(jobId, vec(0));
    await save(near, vec(0, 0.5));
    await save(nearer, vec(0, 0.1));
    await save(far, vec(7));
    const found = await findSimilarJobs(db, { candidateId, jobId, minSimilarity: 0.8, limit: 10 });
    expect(found.map((f) => f.jobId)).toEqual([nearer, near]);
    expect(found[0]?.similarity).toBeCloseTo(1 / Math.sqrt(1.01), 5);
  });

  it("compares only each job's newest vector", async () => {
    const other = await addJob("Backend Engineer II");
    await save(jobId, vec(0));
    await save(other, vec(0), sha("a"));
    // The other job's text changed and now points elsewhere.
    await save(other, vec(9), sha("b"));
    expect(
      await findSimilarJobs(db, { candidateId, jobId, minSimilarity: 0.5, limit: 10 }),
    ).toEqual([]);
  });

  it("leaves out a job whose posting is closed", async () => {
    const other = await addJob("Backend Engineer II");
    await save(jobId, vec(0));
    await save(other, vec(0));
    for (const at of ["2026-11-01T00:00:00Z", "2026-11-02T00:00:00Z"]) {
      await db
        .insert(postingCheck)
        .values({ candidateId, jobId: other, outcome: "closed", checkedAt: new Date(at) });
    }
    expect(
      await findSimilarJobs(db, { candidateId, jobId, minSimilarity: 0.5, limit: 10 }),
    ).toEqual([]);
  });

  it("fills its limit with open jobs when the most alike one is closed", async () => {
    const closedJob = await addJob("Backend Engineer II");
    const open = await addJob("Backend Engineer, Platform");
    await save(jobId, vec(0));
    await save(closedJob, vec(0));
    await save(open, vec(0, 0.2));
    await closePosting(closedJob);
    expect(
      (await findSimilarJobs(db, { candidateId, jobId, minSimilarity: 0.5, limit: 1 })).map(
        (f) => f.jobId,
      ),
    ).toEqual([open]);
  });

  it("raises nothing for a job whose own posting is closed", async () => {
    const other = await addJob("Backend Engineer II");
    await save(jobId, vec(0));
    await save(other, vec(0));
    await closePosting(jobId);
    expect(
      await findSimilarJobs(db, { candidateId, jobId, minSimilarity: 0.5, limit: 10 }),
    ).toEqual([]);
  });

  it("is empty for a job with no vector", async () => {
    const other = await addJob("Backend Engineer II");
    await save(other, vec(0));
    expect(await findSimilarJobs(db, { candidateId, jobId, minSimilarity: 0, limit: 10 })).toEqual(
      [],
    );
  });

  it("never compares with another candidate's jobs", async () => {
    const other = await seedApplication(db, "queued");
    await save(jobId, vec(0));
    await saveJobEmbedding(db, {
      candidateId: CandidateId.parse(other.candidateId),
      jobId: other.jobId,
      textSha256: sha("a"),
      embedding: vec(0),
    });
    expect(await findSimilarJobs(db, { candidateId, jobId, minSimilarity: 0, limit: 10 })).toEqual(
      [],
    );
  });
});

describe("recordDuplicateSuggestion (NS-129)", () => {
  it("stores a pair once, whichever way round, with one fixed-word event", async () => {
    const other = await addJob("Backend Engineer II");
    expect(
      await recordDuplicateSuggestion(db, {
        candidateId,
        jobIds: [jobId, other],
        similarity: 0.91234,
      }),
    ).toEqual({
      status: "stored",
    });
    expect(
      await recordDuplicateSuggestion(db, {
        candidateId,
        jobIds: [other, jobId],
        similarity: 0.95,
      }),
    ).toEqual({
      status: "exists",
    });
    const events = await db
      .select()
      .from(domainEvent)
      .where(eq(domainEvent.type, "job.duplicate_suggested"));
    const [a, b] = [jobId, other].sort();
    expect(events.map((e) => [e.reason, e.actor, e.payload])).toEqual([
      [
        DUPLICATE_SUGGESTED_REASON,
        "system",
        expect.objectContaining({ jobA: a, jobB: b, similarity: 0.912 }),
      ],
    ]);
    expect(await db.select().from(jobDuplicateSuggestion)).toHaveLength(1);
  });

  it("refuses a job paired with itself or a similarity outside 0 to 1", async () => {
    await expect(
      recordDuplicateSuggestion(db, { candidateId, jobIds: [jobId, jobId], similarity: 0.9 }),
    ).rejects.toThrow(RangeError);
    const other = await addJob("Backend Engineer II");
    await expect(
      recordDuplicateSuggestion(db, { candidateId, jobIds: [jobId, other], similarity: 1.2 }),
    ).rejects.toThrow(RangeError);
  });

  it("refuses another candidate's job", async () => {
    const other = await seedApplication(db, "queued");
    await expect(
      recordDuplicateSuggestion(db, { candidateId, jobIds: [jobId, other.jobId], similarity: 0.9 }),
    ).rejects.toThrow("job.duplicate_suggest failed");
  });
});

describe("the job_embedding and job_duplicate_suggestion tables", () => {
  it("refuse UPDATE, DELETE and TRUNCATE", async () => {
    const other = await addJob("Backend Engineer II");
    await save(jobId, vec(0));
    await recordDuplicateSuggestion(db, { candidateId, jobIds: [jobId, other], similarity: 0.9 });
    const states = [];
    for (const table of ["job_embedding", "job_duplicate_suggestion"]) {
      states.push(await sqlState(db.execute(sql.raw(`UPDATE ${table} SET created_at = now()`))));
      states.push(await sqlState(db.execute(sql.raw(`DELETE FROM ${table}`))));
      states.push(await sqlState(db.execute(sql.raw(`TRUNCATE ${table}`))));
    }
    expect(states).toEqual(new Array(6).fill(RESTRICT_VIOLATION));
  });

  it("refuse another model, a pair out of order and a bad hash", async () => {
    const other = await addJob("Backend Engineer II");
    const [a, b] = [jobId, other].sort() as [string, string];
    expect([
      await sqlState(
        db.insert(jobEmbedding).values({
          candidateId,
          jobId,
          model: "text-embedding-3-large",
          dimensions: 512,
          textSha256: sha("a"),
          embedding: vec(0),
        }),
      ),
      await sqlState(
        db.insert(jobEmbedding).values({
          candidateId,
          jobId,
          model: "text-embedding-3-small",
          dimensions: 512,
          textSha256: "ABC",
          embedding: vec(0),
        }),
      ),
      await sqlState(
        db.insert(jobDuplicateSuggestion).values({
          candidateId,
          jobA: b,
          jobB: a,
          model: "text-embedding-3-small",
          similarity: 0.9,
        }),
      ),
    ]).toEqual([CHECK_VIOLATION, CHECK_VIOLATION, CHECK_VIOLATION]);
  });
});

describe("readEmbeddableJobs (NS-129 slice 3)", () => {
  it("gives ready, open jobs with their company, freshest first", async () => {
    const older = await addJob("Data Engineer");
    await db
      .update(job)
      .set({ postedAt: new Date("2026-01-01T00:00:00Z") })
      .where(eq(job.id, older));
    const closedJob = await addJob("Closed Role");
    await closePosting(closedJob);
    const draft = await addJob("Draft Role");
    await db
      .update(job)
      .set({ status: "draft", title: null, missingFields: ["title"] })
      .where(eq(job.id, draft));
    const found = await readEmbeddableJobs(db, candidateId);
    expect(found.map((j) => [j.jobId, j.company])).toEqual([
      [jobId, "Example Corp"],
      [older, "Example Corp"],
    ]);
  });
});

describe("listDuplicateSuggestions (NS-129 slice 3)", () => {
  it("lists the newest suggestions with both jobs' titles and companies", async () => {
    const other = await addJob("Backend Engineer II");
    await recordDuplicateSuggestion(db, { candidateId, jobIds: [jobId, other], similarity: 0.9 });
    const [item] = await listDuplicateSuggestions(db, candidateId);
    const [a, b] = [jobId, other].sort();
    const title = (id: string | undefined) =>
      id === jobId ? "Backend Engineer" : "Backend Engineer II";
    expect(item?.jobs.map(({ application: _application, ...j }) => j)).toEqual([
      { jobId: a, title: title(a), company: "Example Corp" },
      { jobId: b, title: title(b), company: "Example Corp" },
    ]);
    expect(item?.similarity).toBeCloseTo(0.9, 5);
  });

  it("never lists another candidate's suggestions", async () => {
    const other = await addJob("Backend Engineer II");
    await recordDuplicateSuggestion(db, { candidateId, jobIds: [jobId, other], similarity: 0.9 });
    const stranger = await seedApplication(db, "queued");
    expect(await listDuplicateSuggestions(db, CandidateId.parse(stranger.candidateId))).toEqual([]);
  });
});

// Paul's "Not the same job" (NS-284, #469 item 3).
describe("dismissDuplicateSuggestion (NS-284)", () => {
  // One suggestion for the seeded job and a second one, and its id.
  async function suggest(): Promise<string> {
    const other = await addJob("Backend Engineer II");
    await recordDuplicateSuggestion(db, { candidateId, jobIds: [jobId, other], similarity: 0.9 });
    const [item] = await listDuplicateSuggestions(db, candidateId);
    if (item === undefined) throw new Error("no suggestion");
    return item.suggestionId;
  }

  it("leaves a dismissed pair out of the list, and every other pair in it", async () => {
    const suggestionId = await suggest();
    const third = await addJob("Data Engineer");
    await recordDuplicateSuggestion(db, { candidateId, jobIds: [jobId, third], similarity: 0.8 });
    const kept = (await listDuplicateSuggestions(db, candidateId)).find(
      (i) => i.suggestionId !== suggestionId,
    )?.suggestionId;
    const result = await dismissDuplicateSuggestion(db, { candidateId, suggestionId });
    const listed = (await listDuplicateSuggestions(db, candidateId)).map((i) => i.suggestionId);
    expect([result, typeof kept, listed]).toEqual([
      { ok: true, status: "dismissed" },
      "string",
      [kept],
    ]);
  });

  it("stores one dismissal and one event by Paul when he dismisses it twice", async () => {
    const suggestionId = await suggest();
    await dismissDuplicateSuggestion(db, { candidateId, suggestionId });
    const again = await dismissDuplicateSuggestion(db, { candidateId, suggestionId });
    const events = await db
      .select({ actor: domainEvent.actor, reason: domainEvent.reason })
      .from(domainEvent)
      .where(eq(domainEvent.type, "job.duplicate_dismissed"));
    expect([again, events]).toEqual([
      { ok: true, status: "already" },
      [{ actor: "user", reason: DUPLICATE_DISMISSED_REASON }],
    ]);
  });

  it("puts ids only in the event, never a title or company", async () => {
    const suggestionId = await suggest();
    await dismissDuplicateSuggestion(db, { candidateId, suggestionId });
    const [event] = await db
      .select({ payload: domainEvent.payload })
      .from(domainEvent)
      .where(eq(domainEvent.type, "job.duplicate_dismissed"));
    expect(Object.keys(event?.payload ?? {}).sort()).toEqual(["jobA", "jobB", "suggestionId"]);
  });

  it("refuses another candidate's suggestion and a malformed id, and stores nothing", async () => {
    const suggestionId = await suggest();
    const stranger = CandidateId.parse((await seedApplication(db, "queued")).candidateId);
    const results = [
      await dismissDuplicateSuggestion(db, { candidateId: stranger, suggestionId }),
      await dismissDuplicateSuggestion(db, { candidateId, suggestionId: "not-an-id" }),
    ];
    const rows = await db.select().from(jobDuplicateDismissal);
    expect([results, rows.length]).toEqual([
      [
        { ok: false, error: { kind: "NotFound" } },
        { ok: false, error: { kind: "NotFound" } },
      ],
      0,
    ]);
  });

  it("is refused by the table for another candidate's suggestion", async () => {
    const suggestionId = await suggest();
    const stranger = CandidateId.parse((await seedApplication(db, "queued")).candidateId);
    const state = await sqlState(
      db.insert(jobDuplicateDismissal).values({ candidateId: stranger, suggestionId }),
    );
    expect(state).toBe(FOREIGN_KEY_VIOLATION);
  });

  it("refuses UPDATE, DELETE and TRUNCATE on dismissals", async () => {
    const suggestionId = await suggest();
    await dismissDuplicateSuggestion(db, { candidateId, suggestionId });
    const states = [
      await sqlState(db.execute(sql.raw("UPDATE job_duplicate_dismissal SET created_at = now()"))),
      await sqlState(db.execute(sql.raw("DELETE FROM job_duplicate_dismissal"))),
      await sqlState(db.execute(sql.raw("TRUNCATE job_duplicate_dismissal"))),
    ];
    expect(states).toEqual(new Array(3).fill(RESTRICT_VIOLATION));
  });
});

describe("confirmDuplicateSuggestion", () => {
  async function pair() {
    const other = await addJob("Backend Engineer II");
    await recordDuplicateSuggestion(db, { candidateId, jobIds: [jobId, other], similarity: 0.9 });
    const [found] = await listDuplicateSuggestions(db, candidateId);
    if (!found) throw new Error("fixture missing");
    return { other, suggestionId: found.suggestionId };
  }
  it("keeps suggestions actionable, but blocks stale manual preparation after linking", async () => {
    const { other, suggestionId } = await pair();
    const match = async () => (await readDuplicateContext(db, candidateId)).get(other);
    expect(await match()).toMatchObject({
      jobId,
      suggestionId,
      confirmed: false,
      status: "queued",
    });
    await confirmDuplicateSuggestion(db, { candidateId, suggestionId });
    expect(await match()).toMatchObject({ jobId, suggestionId, confirmed: true, status: "queued" });
    expect(await queueJobForUser(db, candidateId, other)).toEqual({
      ok: false,
      error: { kind: "LinkedApplication" },
    });
    expect(await db.select().from(application)).toHaveLength(1);
  });
  async function removedLinkedPair() {
    const { other, suggestionId } = await pair();
    await confirmDuplicateSuggestion(db, { candidateId, suggestionId });
    const [app] = await db
      .select({ id: application.id })
      .from(application)
      .where(eq(application.jobId, jobId));
    if (!app) throw Error("missing application");
    expect((await removeFromQueue(db, candidateId, app.id)).ok).toBe(true);
    return { other, id: app.id };
  }
  it("keeps a removed copy out of the queue while its linked job is active", async () => {
    const { other, id } = await removedLinkedPair();
    const available = async () => (await readPutBackable(db, candidateId, [id])).has(id);
    expect(await available()).toBe(true);
    const twin = await queueJobForUser(db, candidateId, other);
    if (!twin.ok) throw Error(twin.error.kind);
    expect(await available()).toBe(false);
    expect(await putBackInQueue(db, candidateId, id)).toEqual({
      ok: false,
      error: { kind: "LinkedApplication" },
    });
    expect((await removeFromQueue(db, candidateId, twin.value.applicationId)).ok).toBe(true);
    expect(await available()).toBe(true);
    expect((await putBackInQueue(db, candidateId, id)).ok).toBe(true);
  });
  it("allows only one winner when restoring a removed copy and queueing its twin race", async () => {
    const { other, id } = await removedLinkedPair();
    const results = await Promise.all([
      putBackInQueue(db, candidateId, id),
      queueJobForUser(db, candidateId, other),
    ]);
    expect(results.filter((r) => r.ok)).toHaveLength(1);
    expect(results).toContainEqual({ ok: false, error: { kind: "LinkedApplication" } });
  });
  it("serializes concurrent queue requests on a linked pair", async () => {
    const a = await addJob("Nurse");
    const b = await addJob("Staff Nurse");
    await recordDuplicateSuggestion(db, { candidateId, jobIds: [a, b], similarity: 0.9 });
    const [pair] = await listDuplicateSuggestions(db, candidateId);
    if (!pair) throw Error("missing pair");
    await confirmDuplicateSuggestion(db, { candidateId, suggestionId: pair.suggestionId });
    const results = await Promise.all([a, b].map((id) => queueJobForUser(db, candidateId, id)));
    expect(results.filter((r) => r.ok)).toHaveLength(1);
    expect(results).toContainEqual({ ok: false, error: { kind: "LinkedApplication" } });
  });
  it("preserves a manual queue choice for an unconfirmed match", async () => {
    const { other } = await pair();
    expect((await queueJobForUser(db, candidateId, other)).ok).toBe(true);
  });
  it("resolves review once, preserves applications and duplicate queue holds", async () => {
    const { other, suggestionId } = await pair();
    const before = await db.select().from(application);
    const [shown] = await listDuplicateSuggestions(db, candidateId);
    expect(shown?.jobs.find((j) => j.jobId === jobId)?.application?.status).toBe("queued");
    expect(shown?.jobs.find((j) => j.jobId === other)?.application).toBeNull();
    expect(await confirmDuplicateSuggestion(db, { candidateId, suggestionId })).toEqual({
      ok: true,
      status: "confirmed",
    });
    expect(await confirmDuplicateSuggestion(db, { candidateId, suggestionId })).toEqual({
      ok: true,
      status: "already",
    });
    expect(await listDuplicateSuggestions(db, candidateId)).toEqual([]);
    expect(await readDuplicatePairs(db, candidateId)).toHaveLength(1);
    expect((await readDuplicatesOfApplied(db, candidateId)).get(other)?.jobId).toBe(jobId);
    expect(await db.select().from(application)).toEqual(before);
    expect(await db.select().from(jobDuplicateConfirmation)).toHaveLength(1);
    const events = await db
      .select()
      .from(domainEvent)
      .where(eq(domainEvent.type, "job.duplicate_confirmed"));
    expect(events).toHaveLength(1);
    expect(Object.keys(events[0]?.payload ?? {}).sort()).toEqual(["jobA", "jobB", "suggestionId"]);
  });
  it("rejects conflicting decisions through API writes and raw SQL", async () => {
    const { suggestionId } = await pair();
    await confirmDuplicateSuggestion(db, { candidateId, suggestionId });
    expect(await dismissDuplicateSuggestion(db, { candidateId, suggestionId })).toEqual({
      ok: false,
      error: { kind: "AlreadyResolved" },
    });
    expect(
      await sqlState(db.insert(jobDuplicateDismissal).values({ candidateId, suggestionId })),
    ).toBe(CHECK_VIOLATION);
    const second = await pair();
    await dismissDuplicateSuggestion(db, { candidateId, suggestionId: second.suggestionId });
    expect(
      await confirmDuplicateSuggestion(db, { candidateId, suggestionId: second.suggestionId }),
    ).toEqual({ ok: false, error: { kind: "AlreadyResolved" } });
    expect(
      await sqlState(
        db
          .insert(jobDuplicateConfirmation)
          .values({ candidateId, suggestionId: second.suggestionId }),
      ),
    ).toBe(CHECK_VIOLATION);
  });
  it("isolates candidates and preserves append-only confirmations", async () => {
    const { suggestionId } = await pair();
    const stranger = CandidateId.parse((await seedApplication(db, "queued")).candidateId);
    expect(await confirmDuplicateSuggestion(db, { candidateId: stranger, suggestionId })).toEqual({
      ok: false,
      error: { kind: "NotFound" },
    });
    expect(
      await sqlState(
        db.insert(jobDuplicateConfirmation).values({ candidateId: stranger, suggestionId }),
      ),
    ).toBe(FOREIGN_KEY_VIOLATION);
    await confirmDuplicateSuggestion(db, { candidateId, suggestionId });
    for (const statement of [
      "UPDATE job_duplicate_confirmation SET created_at = now()",
      "DELETE FROM job_duplicate_confirmation",
      "TRUNCATE job_duplicate_confirmation",
    ])
      expect(await sqlState(db.execute(sql.raw(statement)))).toBe(RESTRICT_VIOLATION);
  });
});
