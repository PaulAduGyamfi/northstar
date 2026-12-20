import { CandidateId } from "@northstar/domain";
import { eq, sql } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Db } from "./db.js";
import { readJobDetail } from "./job-detail-read.js";
import {
  fillDraftJob,
  type JobFields,
  listJobs,
  readDedupeCandidates,
  saveIngestedJob,
  setJobField,
} from "./job-write.js";
import { readCheckSources } from "./liveness-write.js";
import { candidate, domainEvent, job, jobSource } from "./schema.js";
import { createTestDb, sqlState } from "./test/pglite.js";

const CHECK_VIOLATION = "23514";

// Synthetic postings only (the repo is public).
const fields: JobFields = {
  title: "Backend Engineer",
  company: "Globex",
  location: "Remote, US",
  remote: "remote",
  salaryMin: 150000,
  salaryMax: 180000,
  salaryCurrency: "USD",
  salaryPeriod: "year",
  seniority: "senior",
  requirements: ["5+ years of TypeScript"],
  niceToHaves: ["Payments experience"],
  applyUrl: "https://boards.example.com/globex/jobs/1/apply",
  ats: "greenhouse",
  description: "Build payment APIs.",
  postedAt: new Date("2026-11-20T10:00:00Z"),
};
const source = {
  url: "https://boards.example.com/globex/jobs/1",
  method: "ats_api" as const,
  ats: "greenhouse" as const,
  atsPostingId: "1",
};

let db: Db;
let close: () => Promise<void>;
let candidateId: CandidateId;

beforeEach(async () => {
  ({ db, close } = await createTestDb());
  const [c] = await db.insert(candidate).values({ displayName: "Test Candidate" }).returning();
  if (!c) throw new Error("no candidate");
  candidateId = CandidateId.parse(c.id);
});

afterEach(async () => {
  await close();
});

const events = () =>
  db
    .select()
    .from(domainEvent)
    .where(eq(domainEvent.candidateId, candidateId))
    .orderBy(domainEvent.position);

describe("saveIngestedJob", () => {
  it("stores a ready job, its company and its source, with a counts-only event", async () => {
    const result = await saveIngestedJob(db, { candidateId, fields, source, mergeInto: null });
    expect(result.status).toBe("created");
    const [row] = await db.select().from(job);
    expect(row).toMatchObject({ status: "ready", title: "Backend Engineer", missingFields: [] });
    expect(await db.select().from(jobSource)).toHaveLength(1);
    const [event] = await events();
    expect(event?.type).toBe("job.ingested");
    expect(event?.payload).toEqual({
      method: "ats_api",
      ats: "greenhouse",
      fieldsFound: 13,
      draft: false,
    });
  });

  it("the same source URL twice changes nothing", async () => {
    await saveIngestedJob(db, { candidateId, fields, source, mergeInto: null });
    const again = await saveIngestedJob(db, { candidateId, fields, source, mergeInto: null });
    expect(again.status).toBe("unchanged");
    expect(await db.select().from(job)).toHaveLength(1);
    expect(await events()).toHaveLength(1);
  });

  it("the same ATS posting at a new URL is unchanged too", async () => {
    await saveIngestedJob(db, { candidateId, fields, source, mergeInto: null });
    const other = { ...source, url: "https://boards.example.com/globex/jobs/1?gh_src=abc" };
    expect(
      (await saveIngestedJob(db, { candidateId, fields, source: other, mergeInto: null })).status,
    ).toBe("unchanged");
  });

  it("merging adds a second source to the existing job and records it", async () => {
    const first = await saveIngestedJob(db, { candidateId, fields, source, mergeInto: null });
    const careers = {
      url: "https://globex.example.com/careers/backend",
      method: "jsonld" as const,
      ats: null,
      atsPostingId: null,
    };
    const merged = await saveIngestedJob(db, {
      candidateId,
      fields,
      source: careers,
      mergeInto: first.jobId,
    });
    expect(merged).toEqual({ status: "merged", jobId: first.jobId });
    expect(await db.select().from(job)).toHaveLength(1);
    expect(await db.select().from(jobSource)).toHaveLength(2);
    expect((await events()).at(-1)).toMatchObject({ type: "job.merged", payload: { sources: 2 } });
  });

  it("stores a job without a title or company as a draft naming what's missing", async () => {
    await saveIngestedJob(db, {
      candidateId,
      fields: { ...fields, title: null, company: null },
      source,
      mergeInto: null,
    });
    const [row] = await db.select().from(job);
    expect(row).toMatchObject({
      status: "draft",
      companyId: null,
      missingFields: ["title", "company"],
    });
  });

  it("reuses a company with the same name, ignoring case", async () => {
    await saveIngestedJob(db, { candidateId, fields, source, mergeInto: null });
    const other = { ...source, url: "https://boards.example.com/globex/jobs/2", atsPostingId: "2" };
    await saveIngestedJob(db, {
      candidateId,
      fields: { ...fields, company: "GLOBEX" },
      source: other,
      mergeInto: null,
    });
    const rows = await db.select().from(job);
    expect(new Set(rows.map((r) => r.companyId)).size).toBe(1);
  });

  it("the event holds counts and the method only, no title, company or text", async () => {
    await saveIngestedJob(db, { candidateId, fields, source, mergeInto: null });
    const [event] = await events();
    const text = JSON.stringify([event?.payload, event?.reason, event?.inputsSummary]);
    for (const value of ["Backend", "Globex", "payment", "boards.example.com"])
      expect(text).not.toContain(value);
  });
});

describe("posting links on the jobs list and detail page", () => {
  const linkedIn = "https://www.linkedin.com/jobs/view/456";
  const employer = "https://careers.example.com/role?jobId=42&source=SN_LinkedIn";
  const wrapper = `https://www.linkedin.com/safety/go/?url=${encodeURIComponent(employer)}&urlhash=example`;
  const add = (url: string, mergeInto: string | null = null) =>
    saveIngestedJob(db, {
      candidateId,
      fields: { ...fields, ats: null, applyUrl: null },
      source: { url, method: "text", ats: null, atsPostingId: null },
      mergeInto,
    });

  async function links(jobId: string) {
    const [row] = await listJobs(db, candidateId);
    const detail = await readJobDetail(db, candidateId, jobId);
    return [row?.url, detail?.url];
  }

  it("prefers a unique external source after an extension capture merges into a LinkedIn job", async () => {
    const { jobId } = await add(linkedIn);
    await add("https://lnkd.in/short", jobId);
    await add("https://localhost/job", jobId);
    expect(await links(jobId)).toEqual([linkedIn, linkedIn]);
    await add(employer, jobId);
    expect(await links(jobId)).toEqual([employer, employer]);
    await add(wrapper, jobId);
    expect(await links(jobId)).toEqual([employer, employer]);
    expect((await listJobs(db, candidateId))[0]?.sources).toBe(5);
    expect((await db.select().from(job))[0]?.url).toBe(linkedIn);
    expect((await readDedupeCandidates(db, candidateId))[0]?.sources.map((s) => s.url)).toEqual(
      expect.arrayContaining([linkedIn, employer, wrapper]),
    );
    await add("https://other.example.com/careers/99", jobId);
    expect(await links(jobId)).toEqual([linkedIn, linkedIn]);
  });

  it("unwraps a historical LinkedIn redirect with no other source", async () => {
    const { jobId } = await add(wrapper);
    expect(await links(jobId)).toEqual([employer, employer]);
  });

  it("leaves the original posting alone for a different host", async () => {
    const canonical = "https://linkedin.com.example.com/role?utm_source=example";
    const { jobId } = await add(canonical);
    await add(employer, jobId);
    expect(await links(jobId)).toEqual([canonical, canonical]);
  });
});

describe("fillDraftJob (NS-338 slice 3)", () => {
  it("completes a source text draft without a manual-add event and preserves source evidence", async () => {
    const result = await saveIngestedJob(db, {
      candidateId,
      mergeInto: null,
      fields: { ...fields, title: null, company: null, ats: null, applyUrl: null },
      source: {
        url: "https://news.example.com/item/1",
        method: "text",
        ats: null,
        atsPostingId: null,
      },
    });
    const before = await db.select().from(jobSource);
    expect(
      await fillDraftJob(db, {
        candidateId,
        jobId: result.jobId,
        title: "Platform Engineer",
        company: "Example Labs",
      }),
    ).toEqual({ ok: true, value: { status: "ready" } });
    expect(await db.select().from(jobSource)).toEqual(before);
    expect((await events()).some((event) => event.type === "job.added_by_user")).toBe(false);
  });
  const draft = async () =>
    (
      await saveIngestedJob(db, {
        candidateId,
        fields: { ...fields, title: null, company: null },
        source,
        mergeInto: null,
      })
    ).jobId;

  it("fills a draft's title and company, makes it ready and records it once", async () => {
    const jobId = await draft();
    const r = await fillDraftJob(db, {
      candidateId,
      jobId,
      title: "Data Engineer",
      company: "Initech",
    });
    const [row] = (await listJobs(db, candidateId)).filter((j) => j.id === jobId);
    const completed = (await events()).filter((e) => e.type === "job.draft_completed");
    expect([r, row?.status, row?.title, row?.company, completed.length]).toEqual([
      { ok: true, value: { status: "ready" } },
      "ready",
      "Data Engineer",
      "Initech",
      1,
    ]);
  });

  it("refuses a job that is already ready, changing nothing", async () => {
    const { jobId } = await saveIngestedJob(db, { candidateId, fields, source, mergeInto: null });
    const r = await fillDraftJob(db, { candidateId, jobId, title: "Other", company: "Other Co" });
    const [row] = (await listJobs(db, candidateId)).filter((j) => j.id === jobId);
    expect([r, row?.title, row?.company]).toEqual([
      { ok: false, error: { kind: "NotDraft" } },
      "Backend Engineer",
      "Globex",
    ]);
  });

  it("completes a draft that had only its title, with the title Paul typed, recorded once", async () => {
    const { jobId } = await saveIngestedJob(db, {
      candidateId,
      fields: { ...fields, company: null },
      source,
      mergeInto: null,
    });
    const r = await fillDraftJob(db, {
      candidateId,
      jobId,
      title: "Data Engineer",
      company: "Initech",
    });
    const [row] = (await listJobs(db, candidateId)).filter((j) => j.id === jobId);
    const completed = (await events()).filter((e) => e.type === "job.draft_completed");
    expect([r, row?.title, row?.company, completed.length]).toEqual([
      { ok: true, value: { status: "ready" } },
      "Data Engineer",
      "Initech",
      1,
    ]);
  });

  it("leaves the company unwritten when the title is refused", async () => {
    const jobId = await draft();
    const r = await fillDraftJob(db, { candidateId, jobId, title: "   ", company: "Initech" });
    const [row] = (await listJobs(db, candidateId)).filter((j) => j.id === jobId);
    expect([r, row?.status, row?.company]).toEqual([
      { ok: false, error: { kind: "BadValue", field: "title" } },
      "draft",
      null,
    ]);
  });

  it("refuses another candidate's draft as not found", async () => {
    const jobId = await draft();
    const other = CandidateId.parse("00000000-0000-4000-8000-0000000000aa");
    expect(
      await fillDraftJob(db, {
        candidateId: other,
        jobId,
        title: "Data Engineer",
        company: "Initech",
      }),
    ).toEqual({ ok: false, error: { kind: "NotFound" } });
  });
});

describe("setJobField", () => {
  it("filling a draft's last missing field makes it ready and records it", async () => {
    const { jobId } = await saveIngestedJob(db, {
      candidateId,
      fields: { ...fields, title: null },
      source,
      mergeInto: null,
    });
    expect(
      await setJobField(db, { candidateId, jobId, field: "title", value: "Backend Engineer" }),
    ).toEqual({
      ok: true,
      value: { status: "ready", missingFields: [] },
    });
    expect((await events()).at(-1)?.type).toBe("job.draft_completed");
  });

  it("refuses a minimum salary above the maximum as a bad value", async () => {
    const { jobId } = await saveIngestedJob(db, { candidateId, fields, source, mergeInto: null });
    expect(
      await setJobField(db, { candidateId, jobId, field: "salaryMin", value: "200000" }),
    ).toEqual({
      ok: false,
      error: { kind: "BadValue", field: "salaryMin" },
    });
  });

  it("puts the model call's record in the ingested event", async () => {
    const call = {
      route: "job-extract",
      promptVersion: 1,
      modelServed: "claude-opus-5-5",
      costUsd: 0.004,
    };
    await saveIngestedJob(db, {
      candidateId,
      fields,
      source: { ...source, method: "model" },
      mergeInto: null,
      call,
    });
    const [event] = await events();
    expect(event?.payload).toMatchObject({ method: "model", ats: "greenhouse", call });
  });

  it("refuses a field that isn't editable and a malformed value", async () => {
    const { jobId } = await saveIngestedJob(db, { candidateId, fields, source, mergeInto: null });
    expect(await setJobField(db, { candidateId, jobId, field: "url", value: "x" })).toEqual({
      ok: false,
      error: { kind: "NotEditable", field: "url" },
    });
    expect(
      await setJobField(db, { candidateId, jobId, field: "salaryMin", value: "lots" }),
    ).toEqual({
      ok: false,
      error: { kind: "BadValue", field: "salaryMin" },
    });
  });
});

describe("reads", () => {
  it("readDedupeCandidates returns each job's company, title, location and description", async () => {
    const { jobId } = await saveIngestedJob(db, { candidateId, fields, source, mergeInto: null });
    expect(await readDedupeCandidates(db, candidateId)).toEqual([
      {
        jobId,
        company: "Globex",
        title: "Backend Engineer",
        location: "Remote, US",
        description: "Build payment APIs.",
        sources: [{ url: source.url, ats: "greenhouse", atsPostingId: "1" }],
      },
    ]);
  });

  it("readDedupeCandidates groups every source under its own job, merged ones included", async () => {
    const { jobId: first } = await saveIngestedJob(db, {
      candidateId,
      fields,
      source,
      mergeInto: null,
    });
    const other = { ...source, url: "https://boards.example.com/globex/jobs/2", atsPostingId: "2" };
    const { jobId: second } = await saveIngestedJob(db, {
      candidateId,
      fields: { ...fields, title: "Data Engineer" },
      source: other,
      mergeInto: null,
    });
    const copy = {
      ...source,
      url: "https://jobs.example.org/globex/backend",
      ats: null,
      atsPostingId: null,
    };
    await saveIngestedJob(db, { candidateId, fields, source: copy, mergeInto: first });
    const read = await readDedupeCandidates(db, candidateId);
    expect(read.find((j) => j.jobId === first)?.sources.map((s) => s.url)).toEqual([
      source.url,
      copy.url,
    ]);
    expect(read.find((j) => j.jobId === second)?.sources.map((s) => s.url)).toEqual([other.url]);
  });

  it("readDedupeCandidates reads past 65,535 jobs, Postgres's limit on one query's parameters", async () => {
    // Drafts with one source each, made in the database: no per-job round trip.
    await db.execute(sql`
      with made as (
        insert into job (candidate_id, url, status)
        select ${candidateId}, 'https://jobs.example.com/' || n, 'draft'
        from generate_series(1, 65600) as n
        returning id, url
      )
      insert into job_source (candidate_id, job_id, url, method)
      select ${candidateId}, id, url, 'text' from made`);
    const read = await readDedupeCandidates(db, candidateId);
    expect([read.length, read.every((j) => j.sources.length === 1)]).toEqual([65600, true]);
  }, 60_000);

  it("readDedupeCandidates leaves out the description of a job first seen over 90 days ago", async () => {
    const { jobId } = await saveIngestedJob(db, { candidateId, fields, source, mergeInto: null });
    const later = new Date(Date.now() + 91 * 86_400_000);
    const [old] = await readDedupeCandidates(db, candidateId, later);
    // Its link and ATS id still match, so it is never saved twice; only the content rule skips it.
    expect(old).toMatchObject({ jobId, description: null, sources: [{ url: source.url }] });
    const [recent] = await readDedupeCandidates(db, candidateId);
    expect(recent?.description).toBe("Build payment APIs.");
  });

  // NS-592: the source the liveness pass would check (readJobsToCheck's own choice), never the job's
  // own `ats` and link, which a page read or a merge leaves different from what the pass checks.
  it("gives no source to check for a job read from its page, though its link is an ATS's", async () => {
    const page = { ...source, method: "jsonld" as const, atsPostingId: null };
    const { jobId } = await saveIngestedJob(db, {
      candidateId,
      fields,
      source: page,
      mergeInto: null,
    });
    const [row] = await listJobs(db, candidateId);
    const detail = await readJobDetail(db, candidateId, jobId);
    expect([row?.checkSource, detail?.checkSource]).toEqual([null, null]);
  });

  it("gives a job the first ATS source the pass would check, even one merged in later", async () => {
    const careers = {
      url: "https://globex.example.com/careers/backend",
      method: "jsonld" as const,
      ats: null,
      atsPostingId: null,
    };
    const first = await saveIngestedJob(db, {
      candidateId,
      fields: { ...fields, ats: null },
      source: careers,
      mergeInto: null,
    });
    await saveIngestedJob(db, { candidateId, fields, source, mergeInto: first.jobId });
    const [row] = await listJobs(db, candidateId);
    const detail = await readJobDetail(db, candidateId, first.jobId);
    const checked = { ats: "greenhouse", url: source.url };
    expect([row?.checkSource, detail?.checkSource]).toEqual([checked, checked]);
  });

  it("reads only the candidate's own sources to check", async () => {
    const [other] = await db
      .insert(candidate)
      .values({ displayName: "Other Candidate" })
      .returning();
    if (!other) throw new Error("no candidate");
    const theirs = await saveIngestedJob(db, {
      candidateId: CandidateId.parse(other.id),
      fields,
      source,
      mergeInto: null,
    });
    const mine = await saveIngestedJob(db, { candidateId, fields, source, mergeInto: null });
    expect([...(await readCheckSources(db, candidateId)).keys()]).toEqual([mine.jobId]);
    expect(theirs.jobId).not.toBe(mine.jobId);
  });

  it("listJobs puts the newest posting first", async () => {
    await saveIngestedJob(db, { candidateId, fields, source, mergeInto: null });
    const newer = { ...source, url: "https://boards.example.com/globex/jobs/2", atsPostingId: "2" };
    await saveIngestedJob(db, {
      candidateId,
      fields: { ...fields, title: "Data Engineer", postedAt: new Date("2026-11-24T10:00:00Z") },
      source: newer,
      mergeInto: null,
    });
    expect((await listJobs(db, candidateId)).map((j) => j.title)).toEqual([
      "Data Engineer",
      "Backend Engineer",
    ]);
  });

  it("the database refuses a ready job without a company", async () => {
    const bad = db
      .insert(job)
      .values({ candidateId, title: "X", url: "https://example.com/x", status: "ready" });
    expect(await sqlState(bad)).toBe(CHECK_VIOLATION);
  });
});

it("keeps direct evidence once and excludes jobs also observed in a feed", async () => {
  const { recordJobChannel, readDirectOnly } = await import("./job-channel.js");
  const { jobId } = await saveIngestedJob(db, { candidateId, fields, source, mergeInto: null });
  expect(await readDirectOnly(db, candidateId)).toEqual(new Set());
  for (let i = 0; i < 2; i++) await recordJobChannel(db, candidateId, "direct", [jobId]);
  expect(await readDirectOnly(db, candidateId)).toEqual(new Set([jobId]));
  await recordJobChannel(db, candidateId, "feed", [jobId]);
  expect(await readDirectOnly(db, candidateId)).toEqual(new Set());
});

it("removes an expired feed-only listing from scoring but keeps an employer-confirmed job", async () => {
  const { recordJobChannel } = await import("./job-channel.js");
  const { readScorableJobs } = await import("./fit-write.js");
  const { jobId } = await saveIngestedJob(db, { candidateId, fields, source, mergeInto: null });
  await recordJobChannel(db, candidateId, "feed", [jobId], new Map([[jobId, new Date(0)]]));
  expect(await readScorableJobs(db, candidateId)).toEqual([]);
  await recordJobChannel(db, candidateId, "direct", [jobId]);
  expect((await readScorableJobs(db, candidateId)).map((j) => j.id)).toEqual([jobId]);
});
