import { createServer, type Server } from "node:http";
import type { FitWhy, JobDetail } from "@northstar/db";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { ApiConfig } from "./config.js";
import {
  DESCRIPTION_LINE_MAX,
  DESCRIPTION_LINES,
  descriptionLines,
  type FillAnswer,
  JOBS_PAGE_MAX,
  JOBS_PAGE_SIZE,
  type JobsPorts,
  jobsEndpoints,
  jobWhy,
  postingLink,
  type QueueAnswer,
  statedPay,
  WHY_MISSING_MAX,
} from "./jobs.js";
import { createApi } from "./server.js";
import { createSessions } from "./sessions.js";
import { portOf, type Sent, send } from "./test/http.js";

// The jobs page's endpoint (NS-130 slice 10) over a real http server, with the readers faked.
// Invented companies, titles and ids only.
const HASH = "62af8704764faf8ea82fc61ce9c4c3908b6cb97d463a634e9e587d7c885db0ef"; // sha256("test-key")
const EXT_HASH = "2f50a0607c1fb6606c98272169b134502f7c188b1e17f3d1579320aa3e3fb6c4";
const WEB = "http://northstar.localhost:3100";
const NOW = new Date("2026-11-27T12:00:00Z");
const APP = "7c9e6679-7425-40de-944b-e07fc1f90ae7";
const hoursAgo = (h: number) => new Date(NOW.getTime() - h * 3_600_000);

type Row = Awaited<ReturnType<JobsPorts["jobs"]>>[number];
const job = (id: string, over: Partial<Row> = {}): Row => ({
  id,
  status: "ready",
  title: "Backend Engineer",
  company: "Initech",
  location: "New York, NY",
  postedAt: hoursAgo(1),
  firstSeenAt: hoursAgo(1),
  url: `https://boards.greenhouse.io/initech/jobs/${id}`,
  checkSource: { ats: "greenhouse", url: `https://boards.greenhouse.io/initech/jobs/${id}` },
  fit: { score: 80, band: "queue", reason: "ok", stretch: false },
  ...over,
});

let coverageFailed = false;
let coverage: Awaited<ReturnType<NonNullable<JobsPorts["alertCoverage"]>>> | undefined;
let server: Server;
let cookie: string;
let jobs: Row[];
let open: Awaited<ReturnType<JobsPorts["open"]>>;
let fail: boolean;
let reads: number;
let whys: Map<string, FitWhy>;
let whyFail: boolean;
let whyAsked: string[][];
let applied: Awaited<ReturnType<NonNullable<JobsPorts["applications"]>>>;
let appliedFail: boolean;
let queueAnswer: QueueAnswer | "throw";
let queued: string[];
let appliedAt: Set<string> | "throw";
let twins: Awaited<ReturnType<NonNullable<JobsPorts["duplicates"]>>> | "throw";
let fillAnswer: FillAnswer | "throw";
let filled: unknown[];
let scored: number;
let scoreFail: boolean;
let removed: Set<string>;
let added: { jobId: string; addedAt: Date }[] | "throw";
let cantPrepare: Set<string> | "throw";
// Held only until the stored Google reads are set up (NS-423).
let needsGoogle: Set<string>;
let cantAsked: string[][];
let detailRow: JobDetail | null | "throw";
let detailAsked: string[];
let keptApps: Set<string>;
// Removed applications Paul may put back (NS-417).
let putBackApps: Set<string>;

beforeEach(async () => {
  jobs = [];
  open = [];
  fail = false;
  reads = 0;
  whys = new Map();
  whyFail = false;
  whyAsked = [];
  applied = [];
  appliedFail = false;
  queueAnswer = { kind: "added", applicationId: APP };
  queued = [];
  added = [];
  removed = new Set();
  appliedAt = new Set();
  twins = new Map();
  cantPrepare = new Set();
  needsGoogle = new Set();
  cantAsked = [];
  detailRow = null;
  detailAsked = [];
  keptApps = new Set();
  putBackApps = new Set();
  fillAnswer = { kind: "ready" };
  filled = [];
  scored = 0;
  scoreFail = false;
  coverage = undefined;
  coverageFailed = false;
  const ports: JobsPorts = {
    alertCoverage: async () => {
      if (coverageFailed) throw new Error("private");
      return coverage;
    },
    directOnly: async () => new Set(["direct", "closed"]),
    saved: async () => {
      if (added === "throw") throw new Error("connection refused (secret detail)");
      return { added, removed };
    },
    removeSaved: async (id) => {
      removed.add(id);
      return "recorded";
    },
    applications: async () => {
      if (appliedFail) throw new Error("connection refused (secret detail)");
      return applied;
    },
    appliedCompanies: async () => {
      if (appliedAt === "throw") throw new Error("connection refused (secret detail)");
      return appliedAt;
    },
    duplicates: async () => {
      if (twins === "throw") throw new Error("connection refused (secret detail)");
      return twins;
    },
    needsGoogle: async () => needsGoogle,
    cantPrepare: async (ids) => {
      cantAsked.push(ids);
      if (cantPrepare === "throw") throw new Error("connection refused (secret detail)");
      return cantPrepare;
    },
    fill: async (input) => {
      filled.push(input);
      if (fillAnswer === "throw") throw new Error("connection refused (secret detail)");
      return fillAnswer;
    },
    score: async () => {
      scored++;
      if (scoreFail) throw new Error("scoring failed (secret detail)");
    },
    queue: async (jobId) => {
      queued.push(jobId);
      if (queueAnswer === "throw") throw new Error("connection refused (secret detail)");
      return queueAnswer;
    },
    jobs: async () => {
      reads++;
      if (fail) throw new Error("connection refused (secret detail)");
      return jobs;
    },
    open: async () => open,
    why: async (ids) => {
      whyAsked.push(ids);
      if (whyFail) throw new Error("connection refused (secret detail)");
      return whys;
    },
    now: () => NOW,
    kept: async () => keptApps,
    putBackable: async () => putBackApps,
    detail: async (jobId) => {
      detailAsked.push(jobId);
      if (detailRow === "throw") throw new Error("connection refused (secret detail)");
      return detailRow;
    },
  };
  const sessions = createSessions(() => 0);
  cookie = `ns_session=${sessions.open().token}`;
  server = createServer();
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  const config: ApiConfig = { signinKeySha256: HASH, port: portOf(server), webOrigin: WEB };
  server.on(
    "request",
    createApi({ config, sessions, extensionTokenSha256: EXT_HASH, extra: jobsEndpoints(ports) }),
  );
});

afterEach(async () => {
  await new Promise<void>((done) => server.close(() => done()));
});

const get = (query = "", headers: Record<string, string> = { cookie }): Promise<Sent> =>
  send(server, { method: "GET", path: `/jobs${query}`, headers });
const body = async (query = "") => JSON.parse((await get(query)).body);

describe("GET /jobs", () => {
  it("refuses no session and the extension token with 401, reading nothing", async () => {
    expect([
      (await get("", {})).status,
      (await get("", { authorization: "Bearer test-extension-token" })).status,
      reads,
    ]).toEqual([401, 401, 0]);
  });

  it("answers one job with only what the page shows", async () => {
    jobs = [job("1")];
    open = [{ id: "1", remote: "hybrid" }];
    expect(await body()).toEqual({
      role: null,
      more: false,
      added: [],
      jobs: [
        {
          rank: 1,
          id: "1",
          application: null,
          appliedAtCompany: false,
          duplicateOf: null,
          notQueued: null,
          title: "Backend Engineer",
          company: "Initech",
          location: "New York, NY",
          remote: "hybrid",
          ageHours: 1,
          fit: { score: 80, band: "queue", reason: "ok", stretch: false },
          url: "https://boards.greenhouse.io/initech/jobs/1",
          why: null,
        },
      ],
    });
  });

  it("orders by fit first, with freshness breaking ties", async () => {
    // An older excellent fit comes before a newer good fit; a weak fit goes last.
    jobs = [
      job("old", {
        postedAt: hoursAgo(48),
        fit: { score: 95, band: "queue", reason: "", stretch: false },
      }),
      job("weak", { fit: { score: 40, band: "skip", reason: "", stretch: false } }),
      job("good"),
    ];
    open = ["old", "weak", "good"].map((id) => ({ id, remote: null }));
    const res = await body();
    expect(res.jobs.map((j: { url: string }) => j.url.split("/").at(-1))).toEqual([
      "old",
      "good",
      "weak",
    ]);
  });

  it("keeps old high scores out of recent matches and ranks by freshness × fit", async () => {
    const fit = (score: number) => ({
      score,
      band: "queue" as const,
      reason: "ok",
      stretch: false,
    });
    jobs = [
      job("stale", { postedAt: hoursAgo(80 * 24), fit: fit(100) }),
      job("week", { postedAt: hoursAgo(5 * 24), fit: fit(90) }),
      job("today", { postedAt: hoursAgo(1 / 3), fit: fit(82) }),
      job("seen", { postedAt: null, firstSeenAt: hoursAgo(30 * 24), fit: fit(97) }),
    ];
    open = jobs.map(({ id }) => ({ id, remote: null }));
    const recent = await body("?view=recent");
    expect(recent.jobs.map((j: Row) => j.id)).toEqual(["today", "week", "seen"]);
    expect(recent.jobs[2]).toMatchObject({ firstSeenOnly: true, ageHours: 720 });
    expect((await body("?view=older")).jobs.map((j: Row) => j.id)).toEqual(["stale"]);
  });

  it("pages every match in stable order past 100 and reads reasons only for visible jobs", async () => {
    jobs = Array.from({ length: 101 }, (_, i) => job(String(i).padStart(3, "0")));
    open = jobs.map(({ id }) => ({ id, remote: null }));
    const ids: string[] = [];
    const pages = Math.ceil(jobs.length / JOBS_PAGE_SIZE);
    for (let page = 1; page <= pages; page++) {
      jobs.reverse();
      const result = await body(`?view=recent&page=${page}`);
      expect(result.pagination).toEqual({ page, pages, total: 101 });
      expect(result.more).toBe(page !== pages);
      expect(result.jobs[0].rank).toBe(ids.length + 1);
      const shown = result.jobs.map((j: Row) => j.id);
      expect(whyAsked.at(-1)).toEqual(shown);
      expect(cantAsked.at(-1)?.length).toEqual(shown.length);
      ids.push(...shown);
    }
    expect(ids).toEqual(jobs.map((j) => j.id).sort());
    expect((await body("?view=recent&page=999")).pagination.page).toBe(pages);
    for (const invalid of ["0", "-1", "1.2", "100000000", "NaN"])
      expect((await get(`?view=recent&page=${invalid}`)).status).toBe(400);
  });

  it("filters the full matching set and sorts before paging or fetching explanations", async () => {
    const count = JOBS_PAGE_SIZE + 2;
    jobs = [
      ...Array.from({ length: JOBS_PAGE_SIZE }, (_, i) => job(`other-${i}`)),
      ...Array.from({ length: count }, (_, i) =>
        job(`hit-${i}`, {
          location: "Austin, TX",
          postedAt: hoursAgo(i + 1),
          fit: { score: 70 + i, band: "queue", reason: "ok", stretch: false },
        }),
      ),
      job("too-old", { location: "Austin", postedAt: hoursAgo(168.1) }),
      job("office", { location: "Austin" }),
      job("low", {
        location: "Austin",
        fit: { score: 69, band: "queue", reason: "ok", stretch: false },
      }),
    ];
    open = jobs.map(({ id }) => ({ id, remote: id === "office" ? "onsite" : "remote" }));
    const query = "?view=recent&work=remote&q=aUsTiN&age=7&score=70&sort=fit";
    const second = await body(`${query}&page=2`);
    expect(second.pagination).toEqual({ total: count, pages: 2, page: 2 });
    expect(second.jobs.map((j: Row) => j.id)).toEqual(["hit-1", "hit-0"]);
    expect(second.jobs[0].rank).toBe(JOBS_PAGE_SIZE + 1);
    expect(whyAsked).toEqual([["hit-1", "hit-0"]]);
    expect((await body(query)).jobs[0].id).toBe(`hit-${count - 1}`);
  });

  it("uses precise posting or first seen times, and keeps unknown companies last in A–Z", async () => {
    jobs = [
      job("a", { company: "  beta  ", postedAt: hoursAgo(1.9) }),
      job("b", { company: null, postedAt: null, firstSeenAt: hoursAgo(1.2) }),
      job("c", { company: "Cyan", postedAt: hoursAgo(1.1) }),
      job("d", { company: "al\u200Bpha", postedAt: hoursAgo(24.01) }),
    ];
    open = jobs.map(({ id }) => ({ id, remote: "hybrid" }));
    const newest = await body("?view=fresh&sort=newest&age=1");
    expect(newest.jobs.map((j: Row) => j.id)).toEqual(["c", "b", "a"]);
    const az = await body("?view=fresh&sort=company");
    expect(az.jobs.map((j: Row) => j.id)).toEqual(["d", "a", "c", "b"]);
    expect((await body("?view=fresh&q=ALPHA")).jobs.map((j: Row) => j.id)).toEqual(["d"]);
  });

  it("filters LinkedIn alerts by the displayed fields without losing grades, deduplication or progress", async () => {
    jobs = [
      job("direct"),
      job("linked", {
        title: "Design Manager",
        fit: { score: 89.7, band: "queue", reason: "ok", stretch: false },
      }),
      job("zero", { fit: { score: 0, band: "skip", reason: "dealbreaker", stretch: false } }),
    ];
    open = jobs.map(({ id }) => ({ id, remote: "hybrid" }));
    const lead = (postingId: string, jobId: string | null, employerUrl: string | null) => ({
      postingId,
      jobId,
      employerUrl,
      title: "Product    Designer",
      company: "Alpha",
      location: "Boston",
      seen: hoursAgo(0.5),
    });
    coverage = {
      messages: 3,
      unique: 5,
      duplicates: 0,
      jobIds: new Set(["linked", "zero"]),
      listings: [
        lead("1", null, "https://jobs.example.com/posting/1"),
        lead("2", null, "https://jobs.example.com/posting/1"),
        lead("3", "linked", null),
        lead("4", null, null),
        lead("5", "zero", null),
      ],
    };
    const query = "?view=recent&source=linkedin";
    const sorted = await body(`${query}&sort=fit`);
    expect(sorted.jobs).toMatchObject([
      { id: "linked", alert: { postingId: "3" }, fit: { score: 90 } },
      { id: "zero", alert: { postingId: "5" }, fit: { score: 0 } },
      { alert: { postingId: "1" }, fit: null },
    ]);
    const scored = await body(`${query}&work=hybrid&score=90&q=MANAGER`);
    expect(scored.jobs.map((j: Row) => j.id)).toEqual(["linked"]);
    const waiting = await body(`${query}&score=unscored`);
    expect(waiting.jobs).toMatchObject([{ alert: { postingId: "1" } }]);
    expect((await body(`${query}&q=product+designer`)).jobs).toEqual(waiting.jobs);
    expect(waiting.linkedin).toEqual(sorted.linkedin);
    expect((await body(`${query}&work=remote`)).jobs).toEqual([]);
    expect((await body("?view=recent&direct=true&score=80")).jobs.map((j: Row) => j.id)).toEqual([
      "direct",
    ]);
  });

  it("rejects unsupported browsing filters before reading jobs", async () => {
    for (const query of [
      "sort=bad",
      "score=-1",
      "age=3",
      "work=any",
      "source=bad",
      `q=${"x".repeat(101)}`,
    ]) {
      expect((await get(`?view=recent&${query}`)).status).toBe(400);
    }
    expect(reads).toBe(0);
  });

  it("excludes applied jobs, confirmed duplicates and stale roles before the fresh page cut", async () => {
    jobs = Array.from({ length: JOBS_PAGE_MAX + 1 }, (_, i) => job(String(i)));
    applied = jobs.map(({ id }) => ({ jobId: id, applicationId: APP, open: true }));
    jobs.push(job("available"), job("twin"), job("stale", { postedAt: hoursAgo(721) }));
    twins = new Map([
      [
        "twin",
        {
          jobId: "1",
          applicationId: APP,
          ats: null,
          status: "queued",
          suggestionId: JOB,
          confirmed: true,
        },
      ],
    ]);
    open = jobs.map(({ id }) => ({ id, remote: null }));
    const result = await body("?view=fresh");
    expect(result.pagination).toEqual({ page: 1, pages: 1, total: 1 });
    expect(result.jobs[0].id).toBe("available");
  });

  it("only includes evidence-backed suggestions in the optional view", async () => {
    jobs = ["ok", "no_resume_match", "no_evidence"].map((reason) =>
      job(reason, {
        fit: { score: 65, band: "suggest", reason, stretch: true },
      }),
    );
    jobs.push(
      job("skip", { fit: { score: 55, band: "skip", reason: "off_target_title", stretch: false } }),
    );
    open = jobs.map(({ id }) => ({ id, remote: null }));
    expect((await body("?view=recent")).jobs).toEqual([]);
    expect((await body("?view=suggested")).jobs.map((j: Row) => j.id)).toEqual(["ok"]);
  });

  it("pages only actionable alerts, mixing them with employer jobs without duplicate matches", async () => {
    jobs = [
      job("board"),
      job("matched"),
      job("closed"),
      job("draft", { status: "draft", title: null, fit: null }),
    ];
    open = [
      { id: "board", remote: null },
      { id: "matched", remote: null },
    ];
    const lead = (
      postingId: string,
      jobId: string | null = null,
      employerUrl: string | null = null,
    ) => ({
      postingId,
      jobId,
      employerUrl,
      title: "  Support   Specialist  ",
      company: "Example",
      location: "Boston",
      seen: hoursAgo(Number(postingId)),
    });
    coverage = {
      messages: 5,
      unique: 56,
      duplicates: 1,
      jobIds: new Set(["matched", "closed", "draft"]),
      listings: [
        ...Array.from({ length: 25 }, (_, i) => lead(String(i + 30))),
        lead("55", null, "https://www.linkedin.com/jobs/view/55/"),
        lead("56", null, "https://127.0.0.1/56"),
        lead("1", null, "https://jobs.example.com/1"),
        lead("2", "matched", "https://jobs.example.com/job?jobId=15&source=SN_LinkedIn"),
        lead("3", "matched"),
        lead("4", "closed"),
        lead("5", "draft", "https://jobs.example.com/4"),
        ...Array.from({ length: 24 }, (_, i) =>
          lead(String(i + 6), null, `https://jobs.example.com/${i + 6}`),
        ),
      ],
    };
    const first = await body("?view=recent&page=1");
    const second = await body("?view=recent&page=2");
    expect(first.pagination).toEqual({ page: 1, pages: 2, total: 28 });
    expect(first.jobs).toHaveLength(25);
    expect(second.jobs).toHaveLength(3);
    expect(first.jobs[0].id).toBe("board");
    expect(first.jobs[1]).toMatchObject({
      title: "Support Specialist",
      alert: { postingId: "1", seen: hoursAgo(1).toISOString() },
      fit: null,
      url: "https://jobs.example.com/1",
      application: null,
    });
    expect(first.jobs[1]).not.toHaveProperty("id");
    expect(first.jobs[2]).toMatchObject({
      id: "matched",
      fit: { score: 80 },
      alert: { postingId: "2" },
      url: "https://jobs.example.com/job?jobId=15&source=SN_LinkedIn",
    });
    expect(first.jobs[3]).toMatchObject({
      id: "draft",
      state: "draft",
      title: null,
      fit: null,
      application: null,
      alert: { postingId: "5", capturedDraft: true },
      url: "https://jobs.example.com/4",
    });
    expect(first.jobs[3]).not.toHaveProperty("saved");
    expect(whyAsked).toEqual([["board", "matched"]]);
    expect([...first.jobs, ...second.jobs].flatMap((j) => j.id ?? [])).toEqual([
      "board",
      "matched",
      "draft",
    ]);
    expect(first.linkedin.unique).toBe(56);
    expect(first.linkedin.progress).toMatchObject({
      unchecked: 27,
      skipped: 0,
      details: 26,
      scoring: 0,
    });
    expect(first.linkedin.progress.examples).toHaveLength(20);
    expect(second.linkedin.progress).toEqual(first.linkedin.progress);
    expect((await body("?view=recent&direct=true")).linkedin.progress).toBeUndefined();
    expect([...first.jobs, ...second.jobs].map((j) => j.alert?.postingId)).not.toContain("55");
    expect((await body("?view=recent&role=Other")).jobs).toEqual([]);
    const fresh = await body("?view=fresh");
    expect(fresh.pagination).toEqual(first.pagination);
    expect(fresh.jobs).toEqual(first.jobs);
    for (const query of [
      "?view=recent&direct=true",
      "?view=fresh&direct=true",
      "?view=suggested",
      "?view=older",
      "?strong=true",
      "",
    ]) {
      expect((await body(query)).jobs.some((j: { alert?: unknown }) => j.alert)).toBe(false);
    }
  });

  it("requires a validated company link on every alert and reuses the employer score", async () => {
    const linkedin = "https://www.linkedin.com/jobs/view/123/";
    const destination = "https://jobs.example.com/job?jobId=42&source=SN_LinkedIn";
    const redirect = `https://www.linkedin.com/safety/go/?url=${encodeURIComponent(destination)}`;
    jobs = [
      job("unresolved", { url: linkedin }),
      job("draft", { status: "draft", url: linkedin }),
      job("unsafe", { url: "http://example.com/job/123" }),
      job("board"),
      job("scored", { url: linkedin }),
      job("direct"),
    ];
    open = jobs.filter((j) => j.status === "ready").map(({ id }) => ({ id, remote: null }));
    const lead = (postingId: string, jobId: string | null, employerUrl: string | null) => ({
      postingId,
      jobId,
      employerUrl,
      title: "Analyst",
      company: "Example",
      location: "Boston",
      seen: NOW,
    });
    coverage = {
      messages: 2,
      unique: 9,
      duplicates: 0,
      jobIds: new Set(["unresolved", "draft", "unsafe", "scored", "board"]),
      listings: [
        lead("1", "unresolved", null),
        lead("2", "draft", linkedin),
        lead("3", "unsafe", null),
        lead("4", null, destination),
        lead("5", "scored", null),
        lead("6", "scored", redirect),
        lead("7", "board", null),
        lead("8", null, job("direct").url),
        lead("9", null, destination),
      ],
    };
    const result = await body("?view=recent");
    expect(result.pagination).toEqual({ page: 1, pages: 1, total: 3 });
    expect(result.jobs).toMatchObject([
      { id: "direct", url: job("direct").url },
      { id: "scored", alert: { postingId: "6" }, url: destination, fit: { score: 80 } },
      { id: "board", alert: { postingId: "7" }, url: job("board").url, fit: { score: 80 } },
    ]);
  });

  it("keeps raw LinkedIn saves out of all rankings while displaying resolved redirects", async () => {
    const linkedin = "https://www.linkedin.com/jobs/view/123/";
    const target = "https://jobs.example.com/job/42";
    jobs = [
      job("direct", { url: linkedin }),
      job("short", { url: "https://lnkd.in/123" }),
      job("old", { url: linkedin, postedAt: hoursAgo(721) }),
      job("suggest", {
        url: linkedin,
        fit: { score: 65, band: "suggest", reason: "ok", stretch: true },
      }),
      job("redirect", {
        url: `https://www.linkedin.com/safety/go/?url=${encodeURIComponent(target)}`,
      }),
    ];
    open = jobs.map(({ id }) => ({ id, remote: null }));
    for (const query of ["?view=recent", "?view=fresh", "?strong=true", ""]) {
      const result = await body(query);
      expect(result.jobs).toMatchObject([{ id: "redirect", url: target }]);
    }
    for (const query of ["?view=recent&direct=true", "?view=suggested", "?view=older"]) {
      expect((await body(query)).jobs).toEqual([]);
    }
  });

  it("marks a partial jobs response so a refresh keeps the last good page", async () => {
    jobs = [job("board")];
    open = [{ id: "board", remote: null }];
    coverageFailed = true;
    const partial = await body("?view=recent");
    expect(partial.alertsUnavailable).toBe(true);
    expect(partial.jobs[0].id).toBe("board");
    expect((await body("?view=fresh")).alertsUnavailable).toBe(true);
    coverageFailed = false;
    expect(await body("?view=recent")).not.toHaveProperty("alertsUnavailable");
  });

  it("counts only open strong employer matches and sends no alert IDs", async () => {
    coverage = {
      messages: 3,
      unique: 5,
      duplicates: 2,
      jobIds: new Set(["closed", "weak", "strong"]),
    };
    jobs = [job("closed"), job("strong"), job("weak", { fit: null })];
    open = [
      { id: "strong", remote: null },
      { id: "weak", remote: null },
    ];
    expect((await body("?direct=true")).linkedin).toEqual({
      messages: 3,
      unique: 5,
      duplicates: 2,
      matched: 2,
      strong: 1,
    });
  });

  it("filters direct-only matches before the page cap and still excludes closed jobs", async () => {
    jobs = [
      ...Array.from({ length: 101 }, (_, i) => job(`other-${i}`)),
      job("direct"),
      job("closed"),
    ];
    open = jobs.filter((j) => j.id !== "closed").map((j) => ({ id: j.id, remote: null }));
    const res = await body("?strong=true&direct=true");
    expect([res.jobs.map((j: { id: string }) => j.id), res.more]).toEqual([["direct"], false]);
  });

  it("returns only strong matches when the app asks for them", async () => {
    jobs = [
      job("strong"),
      job("suggested", { fit: { score: 70, band: "suggest", reason: "ok", stretch: false } }),
      job("weak", { fit: { score: 40, band: "skip", reason: "ok", stretch: false } }),
      job("pending", { fit: null }),
    ];
    open = jobs.map((j) => ({ id: j.id, remote: null }));
    const res = await body("?strong=true");
    expect([res.jobs.map((j: { id: string }) => j.id), res.more]).toEqual([["strong"], false]);
  });

  it("leaves out drafts and jobs whose posting closed", async () => {
    jobs = [job("ready"), job("draft", { status: "draft" }), job("closed")];
    // A closed job isn't among the scorable ones.
    open = [
      { id: "ready", remote: null },
      { id: "draft", remote: null },
    ];
    const res = await body();
    expect(res.jobs.map((j: { url: string }) => j.url.split("/").at(-1))).toEqual(["ready"]);
  });

  it("filters to one role family, matching the directions' wording", async () => {
    jobs = [
      job("a", { title: "Senior Backend Engineer, Payments" }),
      job("b", { title: "Data Engineer" }),
    ];
    open = [
      { id: "a", remote: null },
      { id: "b", remote: null },
    ];
    const res = await body("?role=backend%20engineer");
    expect([res.role, res.jobs.map((j: { title: string }) => j.title)]).toEqual([
      "backend engineer",
      ["Senior Backend Engineer, Payments"],
    ]);
  });

  it("refuses a role longer than the directions ever show", async () => {
    expect((await get(`?role=${"a".repeat(201)}`)).status).toBe(400);
  });

  it("removes hidden characters from posting text and drops a link that isn't https", async () => {
    jobs = [job("1", { title: "Engineer‮​", company: "​", url: "javascript:alert(1)" })];
    open = [{ id: "1", remote: null }];
    const [j] = (await body()).jobs;
    expect([j.title, j.company, j.url]).toEqual(["Engineer", null, null]);
  });

  it(`lists at most ${JOBS_PAGE_MAX} jobs and says there are more`, async () => {
    jobs = Array.from({ length: JOBS_PAGE_MAX + 1 }, (_, i) => job(String(i)));
    open = jobs.map((j) => ({ id: j.id, remote: null }));
    const res = await body();
    expect([res.jobs.length, res.more]).toEqual([JOBS_PAGE_MAX, true]);
  });

  it("passes a fit reason only when it is one of the scorer's plain codes", async () => {
    const fit = (reason: string) => ({
      score: 50,
      band: "suggest" as const,
      reason,
      stretch: false,
    });
    jobs = [
      job("a", { fit: fit("below_threshold:mustHave") }),
      job("b", { fit: fit("<b>Click</b>") }),
    ];
    open = [
      { id: "a", remote: null },
      { id: "b", remote: null },
    ];
    const reasons = (await body()).jobs.map(
      (j: { fit: { reason: string | null } }) => j.fit.reason,
    );
    expect(reasons.sort()).toEqual(["below_threshold:mustHave", null].sort());
  });

  it("answers 503 when the jobs can't be read, never an empty list", async () => {
    fail = true;
    const res = await get();
    expect([res.status, res.body.includes("secret")]).toEqual([503, false]);
  });
});

describe("Recent jobs for earlier link-only LinkedIn imports", () => {
  const target = "https://jobs.example.com/careers/job/42";
  const suggested = (id: string, changes: Partial<Row> = {}) =>
    job(id, {
      url: target,
      fit: { score: 65, band: "suggest", reason: "ok", stretch: true },
      ...changes,
    });
  const alerts = (...urls: string[]) => {
    coverage = {
      messages: 1,
      unique: urls.length,
      duplicates: 0,
      jobIds: new Set(),
      listings: urls.map((employerUrl, index) => ({
        postingId: String(index + 1),
        jobId: null,
        employerUrl,
        title: "Backend engineer",
        company: "Initech, Inc.",
        location: "New York, NY",
        seen: hoursAgo(2),
      })),
    };
  };

  it("filters LinkedIn alerts by application, fit and posting age before pagination", async () => {
    jobs = [
      suggested("match"),
      suggested("past", { url: `${target}/past`, postedAt: hoursAgo(721) }),
      suggested("waiting", { url: `${target}/waiting`, fit: null }),
      suggested("twin", { url: `${target}/twin` }),
    ];
    open = jobs.map(({ id }) => ({ id, remote: null }));
    twins = new Map([
      [
        "twin",
        {
          jobId: "match",
          applicationId: APP,
          ats: null,
          status: "queued",
          suggestionId: JOB,
          confirmed: true,
        },
      ],
    ]);
    alerts(
      target,
      `${target}?source=duplicate`,
      `${target}/past`,
      `${target}/waiting`,
      `${target}/twin`,
      `${target}/link`,
      `${target}/archive`,
    );
    for (const row of coverage?.listings ?? []) {
      if (row.postingId === "3") row.jobId = "past";
      if (row.postingId === "7") row.seen = hoursAgo(721);
    }
    const ids = async (query: string) =>
      (await body(`?view=${query}`)).jobs.map(
        (j: { alert?: { postingId: string } }) => j.alert?.postingId,
      );
    expect(await ids("fresh")).toEqual(["1", "4", "6"]);
    expect(await ids("suggested")).toEqual(["1", "5"]);
    expect(await ids("older")).toEqual(["3", "7"]);
    applied = [{ jobId: "match", applicationId: APP, open: true }];
    expect(await ids("fresh")).toEqual(["4", "6"]);
    for (const view of ["fresh", "older", "suggested"])
      expect(await ids(`${view}&direct=true`)).toEqual([]);
  });

  it("uses the existing job page, evidence and application even below the normal queue band", async () => {
    const tracked = `${target}?source=SN_LinkedIn`;
    alerts(tracked, target);
    jobs = [suggested("known")];
    open = [{ id: "known", remote: "hybrid" }];
    whys = new Map([["known", evidence()]]);
    applied = [{ jobId: "known", applicationId: APP, open: true }];
    const result = await body("?view=recent");
    expect(result.pagination).toEqual({ page: 1, pages: 1, total: 1 });
    expect(result.jobs).toMatchObject([
      {
        id: "known",
        alert: { postingId: "1" },
        url: tracked,
        fit: { score: 65 },
        why: { mustHave: { matched: 1, total: 3 } },
        application: { id: APP },
      },
    ]);
    expect(whyAsked).toEqual([["known"]]);
    expect((await body("?view=recent&direct=true")).jobs).toEqual([]);
  });

  it("shows one row through equivalent board URLs without merging distinct application routes", async () => {
    const board = "https://job-boards.greenhouse.io/initech/jobs/391";
    const portal = "https://jobs.example.com/";
    alerts(`${board}?gh_src=job`, `${portal}#/jobs/17`, `${portal}#/jobs/18`);
    jobs = [job("391"), suggested("route", { url: `${portal}#/jobs/17` })];
    open = jobs.map(({ id }) => ({ id, remote: null }));
    const result = await body("?view=recent");
    expect(result.jobs).toMatchObject([
      { id: "391", alert: { postingId: "1" }, fit: { score: 80 } },
      { id: "route", alert: { postingId: "2" }, fit: { score: 65 } },
      { url: `${portal}#/jobs/18`, fit: null },
    ]);
    expect(result.jobs[2]).not.toHaveProperty("id");
  });

  it("matches an Avature job ID only on the same employer site", async () => {
    const detail = "https://initech.avature.net/en_US/careers/JobDetail";
    alerts(
      `${detail}?jobId=2718&source=SN_LinkedIn`,
      "https://other.avature.net/careers/JobDetail/2718",
    );
    jobs = [suggested("avature", { url: `${detail}/Backend-Engineer/2718` })];
    open = [{ id: "avature", remote: null }];
    const result = await body("?view=recent");
    expect(result.jobs).toMatchObject([
      { id: "avature", alert: { postingId: "1" }, fit: { score: 65 } },
      { alert: { postingId: "2" }, fit: null },
    ]);
    expect(result.jobs[1]).not.toHaveProperty("id");
  });

  it("doesn't lend a grade to an ambiguous, inactive, draft or mismatched posting", async () => {
    const aliases = "https://boards.greenhouse.io/another/jobs/391";
    alerts(
      target,
      aliases,
      ...["old", "closed", "removed", "draft", "company", "title"].map((k) => `${target}/${k}`),
    );
    jobs = [
      suggested("one"),
      suggested("two", { url: `${target}?source=saved` }),
      suggested("391", { url: job("391").url }),
      suggested("old", { url: `${target}/old`, postedAt: hoursAgo(721) }),
      suggested("closed", { url: `${target}/closed` }),
      suggested("removed", { url: `${target}/removed` }),
      suggested("draft", { url: `${target}/draft`, status: "draft", company: null, fit: null }),
      suggested("company", { url: `${target}/company`, company: "Another" }),
      suggested("title", { url: `${target}/title`, title: "Senior Backend Engineer" }),
    ];
    removed.add("removed");
    open = jobs.filter((j) => j.id !== "closed").map(({ id }) => ({ id, remote: null }));
    const result = await body("?view=recent");
    expect(result.jobs).toHaveLength(8);
    expect(result.jobs[0]).toMatchObject({ id: "draft", state: "draft", company: null });
    expect(result.jobs[0]).not.toHaveProperty("alert");
    for (const row of result.jobs) {
      if (row.alert) expect(row).not.toHaveProperty("id");
      expect(row).toMatchObject({ fit: null, why: null, application: null });
    }
  });
});

describe("postingLink", () => {
  it("offers a company URL and never the LinkedIn interstitial or a LinkedIn-only posting", () => {
    const target = "https://jobs.example.com/careers/JobDetail?jobId=15&source=SN_LinkedIn";
    expect(
      postingLink(
        `https://www.linkedin.com/safety/go/?url=${encodeURIComponent(target)}&mt=example`,
      ),
    ).toBe(target);
    expect(postingLink("https://www.linkedin.com/jobs/view/123")).toBeNull();
    expect(postingLink("https://lnkd.in/xyz")).toBeNull();
  });
  it("keeps https links and drops every other kind", () => {
    expect([
      postingLink("https://jobs.example.com/1"),
      postingLink("http://jobs.example.com/1"),
      postingLink("javascript:alert(1)"),
      postingLink("not a link"),
      postingLink("https://user:test-key@example.com/1"),
      postingLink("HTTPS://Jobs.Example.com/1"),
    ]).toEqual([
      "https://jobs.example.com/1",
      null,
      null,
      null,
      null,
      "https://jobs.example.com/1",
    ]);
  });
});

// A stored evidence in the scorer's shape, with an atom id, a model stamp and a dealbreaker that
// must never reach the answer.
const evidence = (over: Record<string, unknown> = {}): FitWhy => ({
  evidence: {
    matched: [
      { requirement: "TypeScript", kind: "must", atomId: "atom-secret-1", term: "typescript" },
      { requirement: "GraphQL", kind: "nice", atomId: "atom-secret-2", term: "graphql" },
    ],
    unmatched: [
      { requirement: "Kubernetes", kind: "must" },
      { requirement: "Terraform\u200b", kind: "must" },
      { requirement: "Rust", kind: "nice" },
    ],
    title: { status: "partial", levelMismatch: true },
    pay: { status: "below", yearly: 90000 },
    place: { status: "ok" },
    dealbreaker: "crypto",
    ...over,
  },
});

describe("GET /jobs's why (NS-130 slice 11, UX-014)", () => {
  it("gives a scored job its checks, must-have counts and unmatched must-haves only", async () => {
    jobs = [job("1")];
    open = [{ id: "1", remote: null }];
    whys = new Map([["1", evidence()]]);
    const res = await get();
    expect(JSON.parse(res.body).jobs[0].why).toEqual({
      title: "partial",
      levelMismatch: true,
      pay: "below",
      place: "ok",
      mustHave: { matched: 1, total: 3 },
      missing: ["Kubernetes", "Terraform"],
      dealbreaker: true,
    });
    expect([
      res.body.includes("atom-secret"),
      res.body.includes("crypto"),
      res.body.includes("GraphQL"),
      res.body.includes("90000"),
    ]).toEqual([false, false, false, false]);
  });

  it("asks only for the listed jobs that have a score", async () => {
    jobs = [job("1"), job("2", { fit: null })];
    open = [
      { id: "1", remote: null },
      { id: "2", remote: null },
    ];
    await get();
    expect(whyAsked).toEqual([["1"]]);
  });

  it("still answers the list, every why null, when the evidence can't be read", async () => {
    jobs = [job("1")];
    open = [{ id: "1", remote: null }];
    whyFail = true;
    const res = await get();
    expect([res.status, JSON.parse(res.body).jobs[0].why, res.body.includes("secret")]).toEqual([
      200,
      null,
      false,
    ]);
  });
});

describe("jobWhy", () => {
  it("lists at most five unmatched must-haves, in the posting's order", () => {
    const unmatched = Array.from({ length: 7 }, (_, i) => ({
      requirement: `Skill ${i}`,
      kind: "must",
    }));
    expect(jobWhy(evidence({ unmatched }))?.missing).toEqual(
      Array.from({ length: WHY_MISSING_MAX }, (_, i) => `Skill ${i}`),
    );
  });

  it("answers null for evidence in another shape, never a guessed why", () => {
    expect([jobWhy(undefined), jobWhy({ evidence: { matched: [] } })]).toEqual([null, null]);
  });
});

describe("GET /jobs: applications (NS-293)", () => {
  it("marks a job that already has an application, open or finished", async () => {
    jobs = [job("1"), job("2"), job("3")];
    open = ["1", "2", "3"].map((id) => ({ id, remote: null }));
    applied = [
      { jobId: "1", applicationId: "a1", open: true },
      { jobId: "2", applicationId: "a2", open: false },
    ];
    const res = await body();
    expect(
      res.jobs.map((j: { id: string; application: unknown }) => [j.id, j.application]),
    ).toEqual([
      ["1", { id: "a1", open: true }],
      ["2", { id: "a2", open: false }],
      ["3", null],
    ]);
  });

  it("still lists the jobs when the applications can't be read", async () => {
    jobs = [job("1")];
    open = [{ id: "1", remote: null }];
    appliedFail = true;
    const res = await body();
    expect(res.jobs.map((j: { application: unknown }) => j.application)).toEqual([null]);
  });
});

const JOB = "0b6d2f4e-9c1a-4f7e-8a3b-5d2c1e0f9a8b";
const queue = (input: unknown, withCookie = true): Promise<Sent> =>
  send(server, {
    method: "POST",
    path: "/jobs/queue",
    headers: {
      ...(withCookie ? { cookie } : {}),
      origin: WEB,
      "content-type": "application/json",
    },
    body: JSON.stringify(input),
  });
const answer = async (input: unknown) => {
  const r = await queue(input);
  return { status: r.status, body: JSON.parse(r.body) };
};

describe("POST /jobs/queue (NS-293)", () => {
  it("refuses no session with 401, queueing nothing", async () => {
    expect([(await queue({ jobId: JOB }, false)).status, queued]).toEqual([401, []]);
  });

  it("refuses a job id that isn't a uuid with 400, queueing nothing", async () => {
    expect([(await queue({ jobId: "1; drop" })).status, queued]).toEqual([400, []]);
  });

  it("answers added with the new application", async () => {
    expect([await answer({ jobId: JOB }), queued]).toEqual([
      { status: 200, body: { result: "added", applicationId: APP } },
      [JOB],
    ]);
  });

  it("answers already added for a job whose application is still open", async () => {
    queueAnswer = { kind: "already_added", applicationId: APP };
    expect(await answer({ jobId: JOB })).toEqual({
      status: 200,
      body: { result: "already_added", applicationId: APP },
    });
  });

  it("refuses a stale queue request after the same role has been linked", async () => {
    queueAnswer = { kind: "linked_application" };
    expect(await answer({ jobId: JOB })).toEqual({
      status: 409,
      body: { error: "linked_application" },
    });
  });

  it("answers each refusal with its own code", async () => {
    const codes: [QueueAnswer["kind"], number][] = [];
    for (const kind of ["not_found", "draft", "posting_closed", "already_applied"] as const) {
      queueAnswer = { kind };
      const r = await answer({ jobId: JOB });
      codes.push([r.body.error, r.status]);
    }
    expect(codes).toEqual([
      ["not_found", 404],
      ["draft", 409],
      ["posting_closed", 409],
      ["already_applied", 409],
    ]);
  });

  it("answers 503 without the database's message when the write fails", async () => {
    queueAnswer = "throw";
    const r = await queue({ jobId: JOB });
    expect([r.status, r.body.includes("secret")]).toEqual([503, false]);
  });
});

describe("jobs at a company Paul already applied to (NS-354)", () => {
  it("marks those jobs, in the ranked list and under the jobs he added", async () => {
    jobs = [job("1"), job("2")];
    open = [
      { id: "1", remote: null },
      { id: "2", remote: null },
    ];
    added = [{ jobId: "2", addedAt: NOW }];
    appliedAt = new Set(["2"]);
    const res = await body();
    expect([
      res.jobs.map((j: { id: string; appliedAtCompany: boolean }) => [j.id, j.appliedAtCompany]),
      res.added.map((a: { appliedAtCompany: boolean }) => a.appliedAtCompany),
    ]).toEqual([
      [
        ["1", false],
        ["2", true],
      ],
      [true],
    ]);
  });

  it("still lists the jobs, none marked, when that read fails", async () => {
    jobs = [job("1")];
    open = [{ id: "1", remote: null }];
    appliedAt = "throw";
    const r = await get();
    expect([
      r.status,
      JSON.parse(r.body).jobs.map((j: { appliedAtCompany: boolean }) => j.appliedAtCompany),
      r.body.includes("secret"),
    ]).toEqual([200, [false], false]);
  });
});

describe("the same role as a job Paul already applied to (NS-409)", () => {
  it("names the job applied to, with its application, in the list and under the jobs he added", async () => {
    jobs = [job("1", { title: "Platform Engineer", company: "Globex" }), job("2")];
    open = [
      { id: "1", remote: null },
      { id: "2", remote: null },
    ];
    applied = [{ jobId: "1", applicationId: APP, open: true }];
    added = [{ jobId: "2", addedAt: NOW }];
    twins = new Map([["2", { jobId: "1", applicationId: APP }]]);
    const res = await body();
    const dupOf = (id: string) => res.jobs.find((j: { id: string }) => j.id === id).duplicateOf;
    const named = { title: "Platform Engineer", company: "Globex", applicationId: APP };
    expect([dupOf("1"), dupOf("2"), res.added[0].duplicateOf]).toEqual([null, named, named]);
  });

  it("includes the stage, decision and posting source without passing along private query parameters", async () => {
    detailRow = detailOf({ application: null });
    jobs = [job("1", { url: "https://hiring.example.com/jobs/1?token=secret" })];
    const context = {
      jobId: "1",
      applicationId: APP,
      ats: null,
      status: "queued",
      suggestionId: JOB,
      confirmed: false,
    };
    twins = new Map([[JOB, context]]);
    const info = JSON.parse((await detail()).body).duplicateOf;
    expect(info).toMatchObject({
      source: "hiring.example.com",
      status: "queued",
      suggestionId: JOB,
      confirmed: false,
    });
    twins = new Map([[JOB, { ...context, ats: "lever", confirmed: true }]]);
    expect(JSON.parse((await detail()).body).duplicateOf).toMatchObject({
      source: "Lever",
      confirmed: true,
    });
  });
  it("shows stage and site on a posting merged at ingest too", async () => {
    jobs = [job("2")];
    open = [{ id: "2", remote: null }];
    applied = [{ jobId: "2", applicationId: APP, open: true, status: "submitted", ats: "ashby" }];
    expect((await body()).jobs[0].application).toEqual({
      id: APP,
      open: true,
      status: "submitted",
      source: "Ashby",
    });
  });
  it("gives no reason for leaving a duplicate out of the queue but the duplicate line", async () => {
    jobs = [job("2")];
    open = [{ id: "2", remote: null }];
    twins = new Map([["2", { jobId: "1", applicationId: APP }]]);
    cantPrepare = new Set(["2"]);
    const res = await body();
    expect([res.jobs[0].notQueued, cantAsked]).toEqual([null, [[]]]);
  });

  it("still lists the jobs, none marked, when that read fails", async () => {
    jobs = [job("1")];
    open = [{ id: "1", remote: null }];
    twins = "throw";
    const r = await get();
    expect([r.status, JSON.parse(r.body).jobs[0].duplicateOf, r.body.includes("secret")]).toEqual([
      200,
      null,
      false,
    ]);
  });

  it("names it on the job's own page too", async () => {
    detailRow = detailOf({ application: null });
    jobs = [job("1", { title: "Platform Engineer", company: "Globex" })];
    twins = new Map([[JOB, { jobId: "1", applicationId: APP }]]);
    expect(JSON.parse((await detail()).body).duplicateOf).toEqual({
      title: "Platform Engineer",
      company: "Globex",
      applicationId: APP,
    });
  });
});

describe("why a strong match wasn't queued (NS-374 finding 6)", () => {
  const notQueued = async () =>
    (await body()).jobs.map((j: { id: string; notQueued: string | null }) => [j.id, j.notQueued]);

  it("names a queue-band job no package can be built for, and leaves the rest null", async () => {
    jobs = [job("1"), job("2")];
    open = [
      { id: "1", remote: null },
      { id: "2", remote: null },
    ];
    cantPrepare = new Set(["1"]);
    expect(await notQueued()).toEqual([
      ["1", "cant_prepare"],
      ["2", null],
    ]);
  });

  it("names a job held only until Gmail and Calendar are connected, after the other reasons (NS-423)", async () => {
    jobs = [job("1"), job("2")];
    open = [
      { id: "1", remote: null },
      { id: "2", remote: null },
    ];
    cantPrepare = new Set(["1"]);
    needsGoogle = new Set(["1", "2"]);
    expect(await notQueued()).toEqual([
      ["1", "cant_prepare"],
      ["2", "needs_google"],
    ]);
  });

  it("names a queue-band job posted over 30 days ago, age first as the queue checks it", async () => {
    jobs = [job("1", { postedAt: hoursAgo(31 * 24), firstSeenAt: hoursAgo(31 * 24) })];
    open = [{ id: "1", remote: null }];
    cantPrepare = new Set(["1"]);
    expect(await notQueued()).toEqual([["1", "too_old"]]);
  });

  it("asks only about queue-band jobs with no application and no application at the company", async () => {
    jobs = [
      job("1"),
      job("2"),
      job("3"),
      job("4", { fit: { score: 60, band: "suggest", reason: "ok", stretch: false } }),
    ];
    open = ["1", "2", "3", "4"].map((id) => ({ id, remote: null }));
    applied = [{ jobId: "2", applicationId: APP, open: true }];
    appliedAt = new Set(["3"]);
    cantPrepare = new Set(["1", "2", "3", "4"]);
    const named = new Map(await notQueued());
    expect([cantAsked, [...named.values()]]).toEqual([[["1"]], ["cant_prepare", null, null, null]]);
  });

  it("names a job Paul added the same way", async () => {
    jobs = [job("1")];
    open = [{ id: "1", remote: null }];
    added = [{ jobId: "1", addedAt: NOW }];
    cantPrepare = new Set(["1"]);
    expect((await body()).added.map((a: { notQueued: string | null }) => a.notQueued)).toEqual([
      "cant_prepare",
    ]);
  });

  it("still lists the jobs, none named, when that read fails", async () => {
    jobs = [job("1")];
    open = [{ id: "1", remote: null }];
    cantPrepare = "throw";
    const r = await get();
    expect([
      r.status,
      JSON.parse(r.body).jobs.map((j: { notQueued: string | null }) => j.notQueued),
      r.body.includes("secret"),
    ]).toEqual([200, [null], false]);
  });
});

describe("jobs Paul added (NS-338)", () => {
  it("shows source drafts without a manual-add event, once, with no invented details", async () => {
    jobs = [job("1", { status: "draft", title: null, company: null, fit: null })];
    added = [];
    expect((await body()).added).toMatchObject([
      { id: "1", state: "draft", title: null, company: null },
    ]);
    added = [{ jobId: "1", addedAt: NOW }];
    expect((await body()).added).toHaveLength(1);
  });
  const mine = (...ids: string[]) => ids.map((jobId) => ({ jobId, addedAt: NOW }));
  const linkedAlerts = (jobId: string, ids = ["29"], seen = NOW) => ({
    messages: ids.length,
    unique: ids.length,
    duplicates: 0,
    jobIds: new Set([jobId]),
    listings: ids.map((postingId) => ({
      postingId,
      jobId,
      employerUrl: null,
      title: "Backend Engineer",
      company: "Initech",
      location: "Boston",
      seen,
    })),
  });

  it("keeps a saved draft editable when its alert is in a filtered view", async () => {
    jobs = [job("draft", { status: "draft", title: null, fit: null })];
    added = mine("draft");
    for (const view of ["fresh", "older"]) {
      coverage = linkedAlerts("draft", ["29"], view === "older" ? hoursAgo(721) : NOW);
      const result = await body(`?view=${view}&source=saved`);
      expect(result.jobs).toMatchObject([
        {
          id: "draft",
          title: null,
          saved: true,
          state: "draft",
          ageHours: 1,
          alert: { postingId: "29" },
        },
      ]);
    }
  });

  it("keeps a save sharing a destination and only attributes the alert to the same role", async () => {
    const url = "https://jobs.example.com/opening/15";
    jobs = [job("found", { url }), job("mine", { url, fit: null })];
    open = jobs.map(({ id }) => ({ id, remote: null }));
    added = mine("mine");
    coverage = linkedAlerts("found");
    expect((await body("?view=recent")).jobs).toMatchObject([
      {
        id: "mine",
        saved: true,
        fit: null,
        alert: { postingId: "29" },
      },
    ]);
    applied = [{ jobId: "found", applicationId: APP, open: true }];
    expect((await body("?view=recent")).jobs).toMatchObject([
      { id: "mine", saved: true, application: null },
      { id: "found", application: { id: APP }, alert: { postingId: "29" } },
    ]);
    applied = [];
    jobs[1] = job("mine", { url, title: "Accountant", fit: null });
    const saved = await body("?view=recent&source=saved");
    expect(saved.jobs).toMatchObject([{ id: "mine", title: "Accountant", fit: null }]);
    expect(saved.jobs[0]).not.toHaveProperty("alert");
    expect((await body("?view=recent&source=linkedin")).jobs).toMatchObject([{ id: "found" }]);
    // The address's public value filters the same jobs as the old internal one (NS-486).
    expect((await body("?view=recent&source=alerts")).jobs).toMatchObject([{ id: "found" }]);
  });

  it("keeps one ranked save and its evidence when two alerts point to the same job", async () => {
    jobs = [job("linked")];
    open = [{ id: "linked", remote: "hybrid" }];
    added = mine("linked");
    whys.set("linked", evidence());
    coverage = linkedAlerts("linked", ["29", "28"]);
    for (const source of ["", "&source=saved", "&source=linkedin"]) {
      const result = await body(`?view=recent${source}`);
      expect(result.jobs).toMatchObject([
        {
          id: "linked",
          saved: true,
          state: "ready",
          alert: { postingId: "29" },
          fit: { score: 80 },
          why: { mustHave: { matched: 1, total: 3 } },
        },
      ]);
      expect(result.pagination.total).toBe(1);
    }
    removed.add("linked");
    added = [];
    expect((await body("?view=recent")).jobs).toEqual([]);
  });

  it("requires a safe company link for a LinkedIn save without an email alert", async () => {
    const url = "https://jobs.example.com/apply/23";
    jobs = [
      job("hidden", { url: "https://linkedin.com/jobs/view/23/" }),
      job("safe", { url: `https://linkedin.com/safety/go/?url=${encodeURIComponent(url)}` }),
      job("saved", { url: `${url}?jobId=22&trk=source#detail`, linkedin: true }),
      job("fake", { url: "https://example.com/posting?source=LinkedIn" }),
    ];
    added = mine("hidden", "safe", "saved", "fake");
    const result = await body("?view=recent&source=linkedin");
    expect(result.jobs).toMatchObject([
      { id: "safe", url, linkedin: true, saved: true },
      { id: "saved", url: `${url}?jobId=22`, linkedin: true, saved: true },
    ]);
    expect(result.jobs[0]).not.toHaveProperty("alert");
    expect((await body("?view=recent&source=saved")).pagination.total).toBe(3);
  });

  it("pages saves and source drafts with ranked jobs, keeping their own state and evidence", async () => {
    jobs = [
      job("found"),
      job("ranked", { postedAt: hoursAgo(2) }),
      job("saved", { postedAt: hoursAgo(3), fit: null, linkedin: true }),
      job("draft", { postedAt: hoursAgo(4), status: "draft", title: null, fit: null }),
      job("removed", { status: "draft", company: null, fit: null }),
      job("closed", { postedAt: hoursAgo(5) }),
      job("old", { postedAt: hoursAgo(721) }),
    ];
    open = ["found", "ranked", "saved", "old"].map((id) => ({ id, remote: "remote" }));
    added = mine("ranked", "saved", "closed", "old");
    removed.add("removed");
    whys.set("ranked", evidence());
    applied = [{ jobId: "closed", applicationId: APP, open: false }];
    const result = await body("?view=recent&sort=newest");
    expect(result.added).toEqual([]);
    expect(result.pagination).toEqual({ page: 1, pages: 1, total: 6 });
    expect(result.jobs).toMatchObject([
      { id: "found" },
      { id: "ranked", saved: true, state: "ready", why: { mustHave: { matched: 1, total: 3 } } },
      { id: "saved", saved: true, state: "ready", fit: null, linkedin: true },
      { id: "draft", state: "draft", title: null, fit: null },
      { id: "closed", saved: true, state: "closed", application: { id: APP } },
      { id: "old", saved: true, state: "ready", notQueued: "too_old" },
    ]);
    expect(result.jobs[3]).not.toHaveProperty("saved");
    expect(cantAsked).toEqual([["found", "ranked", "old"]]);
    const ids = async (query: string) =>
      (await body(`?view=${query}&sort=newest`)).jobs.map((j: Row) => j.id);
    expect(await ids("recent&source=saved")).toEqual(["ranked", "saved", "closed", "old"]);
    expect(await ids("recent&source=linkedin")).toEqual(["saved"]);
    expect(await ids("recent&source=saved&work=remote&score=80&age=7")).toEqual(["ranked"]);
    expect(await ids("fresh&strong=true")).toEqual(["found", "ranked"]);
    expect(await ids("recent&direct=true")).toEqual([]);
  });

  it("finds the page of a saved job after filtering and loads evidence only for that page", async () => {
    jobs = Array.from({ length: 50 }, (_, i) => job(String(i)));
    jobs.push(job(JOB, { postedAt: hoursAgo(721) }), job("found"));
    open = jobs.map(({ id }) => ({ id, remote: null }));
    added = mine(...jobs.slice(0, 51).map((j) => j.id));
    const result = await body(`?view=recent&source=saved&focus=${JOB}&page=1`);
    expect(result.pagination).toEqual({ page: 3, pages: 3, total: 51 });
    expect(result.jobs).toMatchObject([{ id: JOB, rank: 51, saved: true }]);
    expect(result.added).toEqual([]);
    expect(whyAsked).toEqual([[JOB]]);
    expect(cantAsked).toEqual([[JOB]]);
    expect((await body(`?view=recent&focus=${JOB}&age=1`)).pagination.page).toBe(1);
    expect((await get("?view=recent&focus=%3Ctag%3E")).status).toBe(400);
  });

  it("keeps a partial paginated response distinguishable from a successful saved read", async () => {
    jobs = [job("found"), job("draft", { status: "draft", title: null, fit: null })];
    open = [{ id: "found", remote: null }];
    added = "throw";
    const result = await body("?view=recent");
    expect(result.added).toBeNull();
    expect(result.jobs).toMatchObject([{ id: "found" }]);
  });

  it("bounds the legacy list to 50 source drafts and pages all of them in Jobs", async () => {
    jobs = Array.from({ length: 60 }, (_, i) =>
      job(String(i), { status: "draft", title: null, firstSeenAt: hoursAgo(i) }),
    );
    added = [];
    const shown = (await body()).added;
    expect(shown).toHaveLength(50);
    expect(shown[0].id).toBe("0");
    expect(shown.at(-1).id).toBe("49");
    expect((await body("?view=recent&page=3")).pagination).toEqual({
      page: 3,
      pages: 3,
      total: 60,
    });
    expect((await body("?view=recent&source=saved")).pagination.total).toBe(0);
  });

  it("lists a ready, scored job he added with its score", async () => {
    jobs = [job("1")];
    open = [{ id: "1", remote: null }];
    added = mine("1");
    expect((await body()).added).toEqual([
      {
        id: "1",
        state: "ready",
        application: null,
        appliedAtCompany: false,
        duplicateOf: null,
        notQueued: null,
        title: "Backend Engineer",
        company: "Initech",
        fit: { score: 80, band: "queue", reason: "ok", stretch: false },
        why: null,
        remote: null,
        location: "New York, NY",
        ageHours: 1,
        url: "https://boards.greenhouse.io/initech/jobs/1",
      },
    ]);
  });

  it("includes saved evidence off-page without exceeding the 100-ID read limit", async () => {
    jobs = Array.from({ length: 101 }, (_, i) => job(String(i).padStart(3, "0")));
    open = jobs.map(({ id }) => ({ id, remote: "remote" }));
    added = mine("100");
    whys = new Map([["100", evidence()]]);
    const result = await body();
    expect(result.added[0]).toMatchObject({
      id: "100",
      remote: "remote",
      why: { mustHave: { matched: 1, total: 3 } },
    });
    expect(whyAsked.map((ids) => ids.length)).toEqual([100, 1]);
    expect(JSON.stringify(result.added)).not.toContain("atom-secret");
  });

  it("lists a ready job not scored yet with no score", async () => {
    jobs = [job("1", { fit: null })];
    open = [{ id: "1", remote: null }];
    added = mine("1");
    const [row] = (await body()).added;
    expect([row.state, row.fit]).toEqual(["ready", null]);
  });

  it("lists a draft, which the ranked list never shows", async () => {
    jobs = [job("1", { status: "draft", title: null, fit: null })];
    added = mine("1");
    const b = await body();
    expect([
      b.jobs,
      b.added.map((a: { state: string; title: string | null }) => [a.state, a.title]),
    ]).toEqual([[], [["draft", null]]]);
  });

  it("lists a job whose posting closed", async () => {
    jobs = [job("1")];
    open = [];
    added = mine("1");
    expect((await body()).added.map((a: { state: string }) => a.state)).toEqual(["closed"]);
  });

  it("lists a job he added that ranks past the page's cut", async () => {
    jobs = Array.from({ length: JOBS_PAGE_MAX + 1 }, (_, i) =>
      job(String(i), { postedAt: hoursAgo(i), firstSeenAt: hoursAgo(i) }),
    );
    open = jobs.map((j) => ({ id: j.id, remote: null }));
    const last = String(JOBS_PAGE_MAX);
    added = mine(last);
    const b = await body();
    expect([
      b.jobs.some((j: { id: string }) => j.id === last),
      b.added.map((a: { id: string }) => a.id),
    ]).toEqual([false, [last]]);
  });

  it("leaves the ranked list as it is when the added jobs can't be read", async () => {
    jobs = [job("1")];
    open = [{ id: "1", remote: null }];
    added = "throw";
    const res = await get();
    const b = JSON.parse(res.body);
    expect([b.added, b.jobs.length, res.body.includes("secret")]).toEqual([null, 1, false]);
  });
});

const fill = (input: unknown, withCookie = true): Promise<Sent> =>
  send(server, {
    method: "POST",
    path: "/jobs/fill",
    headers: {
      ...(withCookie ? { cookie } : {}),
      origin: WEB,
      "content-type": "application/json",
    },
    body: JSON.stringify(input),
  });
const filling = { jobId: JOB, title: "Data Engineer", company: "Initech" };

describe("POST /jobs/fill (NS-338 slice 3)", () => {
  it("refuses no session with 401, filling nothing", async () => {
    expect([(await fill(filling, false)).status, filled]).toEqual([401, []]);
  });

  it("fills a draft with the trimmed title and company, then scores once", async () => {
    const r = await fill({ ...filling, title: "  Data Engineer  " });
    expect([r.status, JSON.parse(r.body), filled, scored]).toEqual([
      200,
      { result: "ready" },
      [filling],
      1,
    ]);
  });

  it("refuses an empty, overlong or hidden-character value with 400, filling nothing", async () => {
    const statuses: number[] = [];
    for (const bad of [
      { ...filling, title: "   " },
      { ...filling, company: "x".repeat(201) },
      { ...filling, title: "Data\u202eEngineer" },
      { ...filling, company: "Init\nech" },
      { ...filling, title: "Data Engineer\u3164" },
      { ...filling, company: "\u2800Initech" },
      { ...filling, jobId: "1; drop" },
    ]) {
      statuses.push((await fill(bad)).status);
    }
    expect([statuses, filled]).toEqual([[400, 400, 400, 400, 400, 400, 400], []]);
  });

  it("answers not found and not a draft with their own codes, scoring nothing", async () => {
    const codes: [unknown, number][] = [];
    for (const kind of ["not_found", "not_draft"] as const) {
      fillAnswer = { kind };
      const r = await fill(filling);
      codes.push([JSON.parse(r.body).error, r.status]);
    }
    expect([codes, scored]).toEqual([
      [
        ["not_found", 404],
        ["not_draft", 409],
      ],
      0,
    ]);
  });

  it("still answers filled when scoring fails, and never the error's message", async () => {
    scoreFail = true;
    const r = await fill(filling);
    expect([r.status, JSON.parse(r.body), r.body.includes("secret")]).toEqual([
      200,
      { result: "ready" },
      false,
    ]);
  });

  it("answers 503 without the database's message when the write fails", async () => {
    fillAnswer = "throw";
    const r = await fill(filling);
    expect([r.status, r.body.includes("secret")]).toEqual([503, false]);
  });
});

const detailOf = (over: Partial<JobDetail> = {}): JobDetail => ({
  id: JOB,
  status: "ready",
  title: "Backend Engineer",
  company: "Initech",
  location: "New York, NY",
  remote: "hybrid",
  salary: { min: 150_000, max: 180_000, currency: "USD", period: "year" },
  description: "About us\n\nYou build\u202e things.\r\n- Go",
  url: `https://boards.greenhouse.io/initech/jobs/${JOB}`,
  // The source the liveness pass checks: a Greenhouse posting id is a number.
  checkSource: { ats: "greenhouse", url: "https://boards.greenhouse.io/initech/jobs/4001" },
  postedAt: hoursAgo(5),
  firstSeenAt: hoursAgo(5),
  closed: false,
  fit: { score: 80, band: "queue", reason: "ok", stretch: false },
  application: { id: APP, status: "queued" },
  ...over,
});
const detail = (query = `?id=${JOB}`, withCookie = true) =>
  send(server, {
    method: "GET",
    path: `/jobs/detail${query}`,
    headers: withCookie ? { cookie } : {},
  });

describe("postings Northstar can't check are still open (NS-592)", () => {
  // A Lever link on its EU host: the liveness pass has no API it may ask for it.
  const EU = "https://jobs.eu.lever.co/initech/0a0a0a0a-0000-4000-8000-000000000002";

  it("flags a ready job the pass never checks or can't read, on Jobs", async () => {
    jobs = [
      job("1"),
      // Read from its page: a Greenhouse link, but no source the pass checks.
      job("2", { checkSource: null }),
      job("3", { checkSource: { ats: "lever", url: EU } }),
    ];
    open = [
      { id: "1", remote: null },
      { id: "2", remote: null },
      { id: "3", remote: null },
    ];
    const listed = (await body()).jobs as { id: string; openUnverified?: true }[];
    expect(listed.map((j) => [j.id, j.openUnverified ?? false])).toEqual([
      ["1", false],
      ["2", true],
      ["3", true],
    ]);
  });

  it("never sends the checked source's link or site type, only the flag", async () => {
    jobs = [job("1", { checkSource: { ats: "lever", url: EU } })];
    open = [{ id: "1", remote: null }];
    detailRow = detailOf({ checkSource: { ats: "lever", url: EU } });
    const answers = [(await get()).body, (await detail()).body];
    expect(
      answers.map((a) => [a.includes(EU), a.includes('"checkSource"'), a.includes('"lever"')]),
    ).toEqual([
      [false, false, false],
      [false, false, false],
    ]);
  });

  it("flags such a job on its own page, and never a checked, closed or draft one", async () => {
    const pages = [];
    for (const over of [
      {},
      { checkSource: null },
      { checkSource: null, closed: true },
      { checkSource: null, status: "draft" as const },
    ]) {
      detailRow = detailOf(over);
      pages.push(JSON.parse((await detail()).body).openUnverified ?? false);
    }
    expect(pages).toEqual([false, true, false, false]);
  });
});

describe("GET /jobs/detail (the job queue, slice 1)", () => {
  it("refuses no session with 401, reading nothing", async () => {
    detailRow = detailOf();
    expect([(await detail(`?id=${JOB}`, false)).status, detailAsked]).toEqual([401, []]);
  });

  it("answers one job's page with its description as plain lines and its stated pay", async () => {
    detailRow = detailOf();
    const r = await detail();
    expect([r.status, JSON.parse(r.body)]).toEqual([
      200,
      {
        id: JOB,
        state: "ready",
        title: "Backend Engineer",
        company: "Initech",
        location: "New York, NY",
        remote: "hybrid",
        pay: { min: 150_000, max: 180_000, currency: "USD", period: "year" },
        ageHours: 5,
        description: ["About us", "You build things.", "- Go"],
        fit: { score: 80, band: "queue", reason: "ok", stretch: false },
        why: null,
        url: `https://boards.greenhouse.io/initech/jobs/${JOB}`,
        application: { id: APP, status: "queued", kept: false, canPutBack: false },
        appliedAtCompany: false,
        duplicateOf: null,
        notQueued: null,
      },
    ]);
  });

  it("says Paul may put back the job's application he removed (NS-417)", async () => {
    detailRow = detailOf();
    putBackApps = new Set([APP]);
    expect(JSON.parse((await detail()).body).application.canPutBack).toBe(true);
  });

  it("says Paul starred the job's application", async () => {
    detailRow = detailOf();
    keptApps = new Set([APP]);
    expect(JSON.parse((await detail()).body).application.kept).toBe(true);
  });

  it("marks a job at a company Paul already applied to, as Jobs does", async () => {
    detailRow = detailOf({ application: null });
    appliedAt = new Set([JOB]);
    expect(JSON.parse((await detail()).body).appliedAtCompany).toBe(true);
  });

  it("says why the queue leaves out a strong match it can't prepare", async () => {
    detailRow = detailOf({ application: null });
    cantPrepare = new Set([JOB]);
    expect(JSON.parse((await detail()).body).notQueued).toBe("cant_prepare");
  });

  it("says a strong match posted over a month ago is too old for the queue", async () => {
    detailRow = detailOf({
      application: null,
      postedAt: hoursAgo(31 * 24),
      firstSeenAt: hoursAgo(31 * 24),
    });
    expect(JSON.parse((await detail()).body).notQueued).toBe("too_old");
  });

  it("says a closed posting and a draft by their state", async () => {
    detailRow = detailOf({ closed: true });
    const closed = JSON.parse((await detail()).body).state;
    detailRow = detailOf({ status: "draft", title: null, company: null });
    const draft = JSON.parse((await detail()).body).state;
    expect([closed, draft]).toEqual(["closed", "draft"]);
  });

  it("answers 404 for a job that isn't Paul's", async () => {
    detailRow = null;
    expect((await detail()).status).toBe(404);
  });

  it("answers 400 for an id that isn't one, reading nothing", async () => {
    expect([(await detail("?id=1;drop")).status, detailAsked]).toEqual([400, []]);
  });

  it("answers 503 without the database's message when the read fails", async () => {
    detailRow = "throw";
    const r = await detail();
    expect([r.status, r.body.includes("secret")]).toEqual([503, false]);
  });

  it("still answers the job, without a why, when the why can't be read", async () => {
    detailRow = detailOf();
    whyFail = true;
    const r = await detail();
    expect([r.status, JSON.parse(r.body).why, JSON.parse(r.body).fit?.score]).toEqual([
      200,
      null,
      80,
    ]);
  });

  it("never links a posting that isn't https", async () => {
    detailRow = detailOf({ url: "javascript:alert(1)" });
    expect(JSON.parse((await detail()).body).url).toBeNull();
  });
});

describe("descriptionLines", () => {
  it("gives no lines for no description", () => {
    expect(descriptionLines(null)).toEqual([]);
  });

  it("cuts a long line to the line limit", () => {
    expect(descriptionLines("x".repeat(3_000))[0]?.length).toBe(DESCRIPTION_LINE_MAX);
  });

  it("keeps at most the line count limit", () => {
    expect(
      descriptionLines(Array.from({ length: 250 }, (_, i) => `line ${i}`).join("\n")).length,
    ).toBe(DESCRIPTION_LINES);
  });
});

describe("statedPay", () => {
  it("gives no pay when the posting states none and drops a currency that isn't a plain code", () => {
    expect([
      statedPay({ min: null, max: null, currency: "USD", period: "year" }),
      statedPay({ min: 0, max: null, currency: null, period: null }),
      statedPay({ min: 90_000, max: null, currency: "<b>", period: "year" }),
      statedPay({ min: -5, max: 70_000, currency: "USD", period: "year" }),
    ]).toEqual([
      null,
      null,
      { min: 90_000, max: null, currency: null, period: "year" },
      { min: null, max: 70_000, currency: "USD", period: "year" },
    ]);
  });
});

it("removes a source draft only for a signed-in user and keeps it out on refresh", async () => {
  jobs = [job(JOB, { status: "draft", fit: null })];
  const remove = (signedIn: boolean) =>
    send(server, {
      method: "POST",
      path: "/jobs/remove-saved",
      headers: { ...(signedIn ? { cookie } : {}), origin: WEB, "content-type": "application/json" },
      body: JSON.stringify({ jobId: JOB }),
    });
  expect((await remove(false)).status).toBe(401);
  expect((await body()).added).toHaveLength(1);
  expect((await remove(true)).status).toBe(200);
  expect((await body()).added).toEqual([]);
  expect(queued).toEqual([]);
});
