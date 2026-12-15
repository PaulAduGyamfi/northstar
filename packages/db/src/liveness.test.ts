import { CandidateId } from "@northstar/domain";
import { eq, sql } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Db } from "./db.js";
import { readScorableJobs } from "./fit-write.js";
import { recordJobAddedByUser } from "./job-added-write.js";
import { postingCheck } from "./liveness-schema.js";
import {
  isPostingClosed,
  type PostingOutcome,
  readClosedJobIds,
  readJobsToCheck,
  recordBoardListing,
  recordPostingCheck,
  withdrawClosedApplications,
} from "./liveness-write.js";
import { application, domainEvent, job, jobSource } from "./schema.js";
import { createTestDb, seedApplication, sqlState, withTriggersOff } from "./test/pglite.js";

// Posting liveness (NS-173 slice 2). Synthetic jobs and boards only.

const RESTRICT_VIOLATION = "23001";
const GH_URL = "https://boards.greenhouse.io/examplecorp/jobs/4001";
// Cutoffs in the future: every attempt so far counts as "before" them, so only the rule decides.
const LATER = new Date(Date.now() + 60 * 60 * 1000);
const PAST = new Date("2000-01-01T00:00:00Z");

let db: Db;
let close: () => Promise<void>;
let candidateId: CandidateId;
let jobId: string;
let companyId: string;

beforeEach(async () => {
  ({ db, close } = await createTestDb());
  const seeded = await seedApplication(db, "discovered");
  candidateId = CandidateId.parse(seeded.candidateId);
  jobId = seeded.jobId;
  companyId = seeded.companyId;
  await db.insert(jobSource).values({
    candidateId,
    jobId,
    url: GH_URL,
    method: "ats_api",
    ats: "greenhouse",
    atsPostingId: "4001",
  });
});

afterEach(async () => {
  await close();
});

let added = 0;
// Another ready job with one source of its own; returns its id.
async function addJob(source: Partial<typeof jobSource.$inferInsert> = {}): Promise<string> {
  const [j] = await db
    .insert(job)
    .values({
      candidateId,
      companyId,
      title: "Other",
      url: `https://jobs.example.com/${Math.random()}`,
    })
    .returning({ id: job.id });
  if (!j) throw new Error("no job");
  await db.insert(jobSource).values({
    candidateId,
    jobId: j.id,
    url: `https://jobs.lever.co/examplecorp/0a0a0a0a-0000-4000-8000-00000000000${++added}`,
    method: "ats_api",
    ats: "lever",
    atsPostingId: `0a0a0a0a-0000-4000-8000-00000000000${added}`,
    ...source,
  });
  return j.id;
}

const due = (checkedBefore = LATER, closedCheckedBefore = PAST, limit = 50, closedSince = PAST) =>
  readJobsToCheck(db, candidateId, { checkedBefore, closedCheckedBefore, closedSince, limit });
const ids = async (p: ReturnType<typeof due>) => (await p).map((j) => j.jobId);
const record = (outcome: PostingOutcome, id = jobId) =>
  recordPostingCheck(db, { candidateId, jobId: id, ats: "greenhouse", outcome });

describe("readJobsToCheck", () => {
  it("lists a never-checked ready job with its ATS source", async () => {
    expect(await due()).toEqual([{ jobId, ats: "greenhouse", url: GH_URL }]);
  });

  it("skips a job tried since the cutoff, an unavailable attempt included", async () => {
    await record("unavailable");
    expect(await ids(due(PAST))).toEqual([]);
  });

  it("puts never-tried jobs first, then the oldest attempt, up to the limit", async () => {
    await record("open");
    const fresh = await addJob();
    expect([await ids(due()), await ids(due(LATER, PAST, 1))]).toEqual([[fresh, jobId], [fresh]]);
  });

  it("leaves out a source the ATS's API didn't serve, one with no posting id, and a non-API ATS", async () => {
    // A job's sources are append-only (NS-423): this setup turns triggers off to change one.
    await withTriggersOff(db, () =>
      db.update(jobSource).set({ method: "jsonld" }).where(eq(jobSource.jobId, jobId)),
    );
    await addJob({ atsPostingId: null });
    await addJob({ ats: "workday" });
    expect(await due()).toEqual([]);
  });

  it("leaves out a draft job", async () => {
    await db
      .update(job)
      .set({ status: "draft", companyId: null, title: null })
      .where(eq(job.id, jobId));
    expect(await due()).toEqual([]);
  });

  it("re-checks a closed job only past the slower cutoff", async () => {
    await record("closed");
    await record("closed");
    expect([await ids(due(LATER, PAST)), await ids(due(LATER, LATER))]).toEqual([[], [jobId]]);
  });

  // Checks at a given age, inserted as the pass would have written them over the weeks.
  const DAY = 24 * 60 * 60 * 1000;
  const ago = (days: number) => new Date(Date.now() - days * DAY);
  const history = (rows: [PostingOutcome, number][]) =>
    db
      .insert(postingCheck)
      .values(
        rows.map(([outcome, days]) => ({ candidateId, jobId, outcome, checkedAt: ago(days) })),
      );

  it("stops re-checking a job closed since before the cutoff, weekly re-checks and all", async () => {
    // Closed 60 days ago, then re-checked weekly: the newest answer is recent, the closure isn't.
    await history([
      ["closed", 60],
      ["closed", 53],
      ["closed", 10],
      ["closed", 3],
    ]);
    expect(await ids(due(LATER, LATER, 50, ago(30)))).toEqual([]);
  });

  it("re-checks a job that closed again after an open answer, counting from the new closure", async () => {
    await history([
      ["closed", 60],
      ["closed", 53],
      ["open", 10],
      ["closed", 5],
      ["closed", 3],
    ]);
    expect(await ids(due(LATER, LATER, 50, ago(30)))).toEqual([jobId]);
  });

  it("keeps re-checking a job closed once and then open, whatever the closed-since cutoff", async () => {
    await record("closed");
    await record("closed");
    await record("open");
    expect(await ids(due(LATER, PAST, 50, LATER))).toEqual([jobId]);
  });

  it("reads a job's state from its newest answers however many checks came before", async () => {
    for (let i = 0; i < 5; i++) await record("open");
    await record("closed");
    await record("unavailable");
    await record("closed");
    await record("unavailable");
    // Closed by its two newest answers; its place in line is the newest attempt, an unavailable one.
    expect([[...(await readClosedJobIds(db, candidateId))], await ids(due(PAST, PAST))]).toEqual([
      [jobId],
      [],
    ]);
  });
});

describe("recordPostingCheck", () => {
  it("closes a job on its second closed answer in a row, skipping unavailable attempts", async () => {
    const results = [
      await record("closed"),
      await record("unavailable"),
      await record("closed"),
      await record("closed"),
    ];
    const events = await db
      .select({ type: domainEvent.type, payload: domainEvent.payload })
      .from(domainEvent)
      .where(eq(domainEvent.type, "job.closed"));
    expect([results.map((r) => r.closedNow), events]).toEqual([
      [false, false, true, false],
      [{ type: "job.closed", payload: { jobId, ats: "greenhouse" } }],
    ]);
  });

  it("reopens a closed job that answers open again, with one job.reopened event", async () => {
    await record("closed");
    await record("closed");
    const reopened = await record("open");
    const again = await record("open");
    const events = await db
      .select({ type: domainEvent.type })
      .from(domainEvent)
      .where(eq(domainEvent.type, "job.reopened"));
    expect([reopened.reopenedNow, again.reopenedNow, events.length]).toEqual([true, false, 1]);
  });

  it("refuses UPDATE, DELETE and TRUNCATE", async () => {
    await record("open");
    expect([
      await sqlState(db.update(postingCheck).set({ outcome: "closed" })),
      await sqlState(db.delete(postingCheck)),
      await sqlState(db.execute(sql`truncate posting_check`)),
    ]).toEqual([RESTRICT_VIOLATION, RESTRICT_VIOLATION, RESTRICT_VIOLATION]);
  });
});

describe("closed jobs", () => {
  it("checks only requested postings when given a subset, including an empty selection", async () => {
    const other = await addJob();
    for (const id of [jobId, other]) {
      await record("closed", id);
      await record("closed", id);
    }
    expect(await readClosedJobIds(db, candidateId)).toEqual(new Set([jobId, other]));
    expect(await readClosedJobIds(db, candidateId, [other])).toEqual(new Set([other]));
    expect(await readClosedJobIds(db, candidateId, [])).toEqual(new Set());
  });

  it("stay scorable after one closed answer", async () => {
    await record("closed");
    expect([
      [...(await readClosedJobIds(db, candidateId))],
      (await readScorableJobs(db, candidateId)).map((j) => j.id),
    ]).toEqual([[], [jobId]]);
  });

  it("are read back by id and left out of scoring after two, and come back when reopened", async () => {
    await record("closed");
    await record("closed");
    const closed = [...(await readClosedJobIds(db, candidateId))];
    const scorable = (await readScorableJobs(db, candidateId)).map((j) => j.id);
    await record("open");
    const reopened = (await readScorableJobs(db, candidateId)).map((j) => j.id);
    expect([closed, scorable, reopened]).toEqual([[jobId], [], [jobId]]);
  });
});

describe("withdrawClosedApplications (NS-218)", () => {
  // Another job with an application in the given status, its posting already closed.
  async function closedJobWith(status: "submitting" | "submitted" | "queued"): Promise<string> {
    const other = await addJob();
    const [a] = await db
      .insert(application)
      .values({ candidateId, jobId: other, status })
      .returning({ id: application.id });
    if (!a) throw new Error("no application");
    await record("closed", other);
    await record("closed", other);
    return a.id;
  }
  const statusOf = async (id: string) =>
    (await db.select().from(application).where(eq(application.id, id)))[0]?.status;
  const withdrawnEvents = () =>
    db.select().from(domainEvent).where(eq(domainEvent.type, "application.withdrawn"));

  it("withdraws a closed job's application that hasn't gone out, once, saying why", async () => {
    const [seeded] = await db.select().from(application).where(eq(application.jobId, jobId));
    await record("closed");
    await record("closed");
    const first = await withdrawClosedApplications(db, candidateId);
    const second = await withdrawClosedApplications(db, candidateId);
    const events = await withdrawnEvents();
    expect([
      first,
      second,
      await statusOf(seeded?.id ?? ""),
      events.map((e) => [e.actor, e.payload]),
    ]).toEqual([
      { withdrawn: 1, failed: 0 },
      { withdrawn: 0, failed: 0 },
      "withdrawn",
      [["system", { from: "discovered", to: "withdrawn", reasonCode: "posting_closed" }]],
    ]);
  });

  it("leaves an open job's application, and a closed job's submitting or submitted one, alone", async () => {
    await record("closed"); // one closed answer: the seeded job isn't closed yet
    const submitting = await closedJobWith("submitting");
    const submitted = await closedJobWith("submitted");
    const queued = await closedJobWith("queued");
    expect([
      await withdrawClosedApplications(db, candidateId),
      await statusOf(submitting),
      await statusOf(submitted),
      await statusOf(queued),
      (await db.select().from(application).where(eq(application.jobId, jobId)))[0]?.status,
    ]).toEqual([{ withdrawn: 1, failed: 0 }, "submitting", "submitted", "withdrawn", "discovered"]);
  });
});

describe("isPostingClosed (NS-218)", () => {
  it("is true for an application whose job closed, and false before and for an unknown one", async () => {
    const [seeded] = await db.select().from(application).where(eq(application.jobId, jobId));
    const id = seeded?.id ?? "";
    const before = await isPostingClosed(db, candidateId, id);
    await record("closed");
    await record("closed");
    expect([
      before,
      await isPostingClosed(db, candidateId, id),
      await isPostingClosed(db, candidateId, "00000000-0000-4000-8000-000000000009"),
    ]).toEqual([false, true, false]);
  });
});

describe("recordBoardListing (NS-426)", () => {
  const PREFIX = "https://boards.greenhouse.io/examplecorp/jobs/";
  const HOUR = 60 * 60 * 1000;
  const listing = (seen: { urls?: string[]; atsIds?: string[] } = {}, now = new Date()) =>
    recordBoardListing(db, {
      candidateId,
      ats: "greenhouse",
      postingPrefix: PREFIX,
      seen: { urls: new Set(seen.urls ?? []), atsIds: new Set(seen.atsIds ?? []) },
      minClosedGapMs: 6 * HOUR,
      now,
    });
  const later = (hours: number) => new Date(Date.now() + hours * HOUR);

  it("closes a job its board left out of two complete reads at least the gap apart", async () => {
    const first = await listing({}, new Date());
    const tooSoon = await listing({}, later(1));
    const second = await listing({}, later(7));
    expect([first.marked, tooSoon.marked, second.closed]).toEqual([1, 0, 1]);
    expect([...(await readClosedJobIds(db, candidateId))]).toEqual([jobId]);
  });

  it("never closes a job the listing shows, by its link or its ATS posting id", async () => {
    await listing({ urls: [GH_URL] });
    await listing({ atsIds: ["4001"] }, later(7));
    expect(await db.select().from(postingCheck)).toEqual([]);
  });

  it("starts over when a job missed once is seen again", async () => {
    await listing();
    await listing({ atsIds: ["4001"] }, later(7));
    const missedAgain = await listing({}, later(14));
    expect([missedAgain.closed, (await readClosedJobIds(db, candidateId)).size]).toEqual([0, 0]);
  });

  it("reopens a closed job its board lists again", async () => {
    await listing();
    await listing({}, later(7));
    const back = await listing({ urls: [GH_URL] }, later(8));
    expect([back.reopened, (await readClosedJobIds(db, candidateId)).size]).toEqual([1, 0]);
  });

  it("leaves alone a job with a source on another board or site", async () => {
    await db.insert(jobSource).values({
      candidateId,
      jobId,
      url: "https://jobs.example.org/examplecorp/backend",
      method: "jsonld",
    });
    await listing();
    await listing({}, later(7));
    expect(await db.select().from(postingCheck)).toEqual([]);
  });

  it("leaves alone a job under the board's prefix that wasn't read from the board's list API", async () => {
    // As an unlisted Ashby posting saved from its page's JSON-LD: the list never shows it.
    const unlisted = await addJob({
      url: `${PREFIX}4999`,
      method: "jsonld",
      ats: "greenhouse",
      atsPostingId: "4999",
    });
    await listing({ urls: [GH_URL] });
    await listing({ urls: [GH_URL] }, later(7));
    expect((await db.select().from(postingCheck)).map((c) => c.jobId)).not.toContain(unlisted);
  });

  it("leaves alone a job Paul added himself", async () => {
    await recordJobAddedByUser(db, { candidateId, jobId });
    await listing();
    await listing({}, later(7));
    expect(await db.select().from(postingCheck)).toEqual([]);
  });

  it("leaves alone another board's job and a draft", async () => {
    const other = await addJob({
      url: "https://boards.greenhouse.io/othercorp/jobs/9",
      ats: "greenhouse",
      atsPostingId: "9",
    });
    await db.update(job).set({ status: "draft", title: null }).where(eq(job.id, jobId));
    await listing();
    await listing({}, later(7));
    expect([
      (await readClosedJobIds(db, candidateId)).has(other),
      await db.select().from(postingCheck),
    ]).toEqual([false, []]);
  });

  it("stores no second closed answer inside the gap, even from a write that read the checks first", async () => {
    // As two passes at once would: each read no closed answer, then both write.
    const gap = { ms: 6 * HOUR, now: new Date() };
    const first = await recordPostingCheck(db, {
      candidateId,
      jobId,
      ats: "greenhouse",
      outcome: "closed",
      closedGap: gap,
    });
    const second = await recordPostingCheck(db, {
      candidateId,
      jobId,
      ats: "greenhouse",
      outcome: "closed",
      closedGap: gap,
    });
    expect([first.skipped, second.skipped, (await db.select().from(postingCheck)).length]).toEqual([
      undefined,
      true,
      1,
    ]);
  });

  it("reads a prefix's LIKE wildcards as plain characters", async () => {
    // A board named with `_` must not match a board whose name has any character there.
    const other = await addJob({ url: "https://boards.greenhouse.io/exampleXcorp/jobs/9" });
    await recordBoardListing(db, {
      candidateId,
      ats: "greenhouse",
      postingPrefix: "https://boards.greenhouse.io/example_corp/jobs/",
      seen: { urls: new Set(), atsIds: new Set() },
      minClosedGapMs: 0,
      now: new Date(),
    });
    expect((await db.select().from(postingCheck)).map((c) => c.jobId)).not.toContain(other);
  });
});
