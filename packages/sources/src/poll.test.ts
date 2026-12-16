import type { DedupeCandidate, NextState, PollResult, SaveResult, Watch } from "@northstar/db";
import { type CallDecision, type CallOutcome, feedLine } from "@northstar/domain";
import { trace } from "@opentelemetry/api";
import {
  BasicTracerProvider,
  InMemorySpanExporter,
  SimpleSpanProcessor,
} from "@opentelemetry/sdk-trace-base";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { PREFS } from "./fit/test/sample.js";
import {
  FOUND_POLLS_PER_PASS,
  GONE_PROBE_MINUTES,
  MAX_DETAIL_READS,
  nextState,
  type PollDeps,
  pollDue,
  QUARANTINE_PROBE_MINUTES,
  QUARANTINE_PROBES_PER_PASS,
  TIER_MINUTES,
} from "./poll.js";
import { fakeWeb, type Page } from "./test/fake-web.js";

// Synthetic boards and postings only (invented companies and ids).
const T0 = new Date("2026-11-25T12:00:00Z");
const at = (min: number) => new Date(T0.getTime() + min * 60_000);
const GH =
  "https://boards-api.greenhouse.io/v1/boards/globex/jobs?content=true&pay_transparency=true";
const LEVER = "https://api.lever.co/v0/postings/initech?mode=json";

const ghJob = (id: number, title = `Engineer ${id}`, location = `Office ${id}`) => ({
  id,
  title,
  company_name: "Globex",
  location: { name: location },
  first_published: "2026-11-25T11:00:00Z",
});

const watch = (over: Partial<Watch>): Watch => ({
  id: "w-globex",
  ats: "greenhouse",
  board: "globex",
  url: "https://boards.greenhouse.io/globex",
  tier: 1,
  status: "ok",
  nextPollAt: T0,
  lastPolledAt: null,
  lastSuccessAt: null,
  consecutiveFailures: 0,
  consecutiveEmpty: 0,
  lastError: null,
  jobsFound: 0,
  origin: "paul",
  ...over,
});

// Kill switches and breakers in memory: every subsystem on and every call allowed unless a test
// says otherwise. `reports` keeps what pollDue told the breaker, in order.
function fakeGuard() {
  const off = new Set<string>();
  const decisions = new Map<string, CallDecision>();
  const reports: { dependency: string; outcome: CallOutcome; probeToken: string | null }[] = [];
  const asked: string[] = [];
  let broken = false;
  const guard: PollDeps["guard"] = {
    isOn: async (subsystem) => {
      if (broken) throw new Error("database down");
      return !off.has(subsystem);
    },
    acquire: async (dependency) => {
      if (broken) throw new Error("database down");
      asked.push(dependency);
      return decisions.get(dependency) ?? { allowed: true, probe: false };
    },
    report: async (dependency, outcome, probeToken) => {
      reports.push({ dependency, outcome, probeToken });
    },
  };
  return { guard, off, decisions, reports, asked, breakAll: () => (broken = true) };
}

// An in-memory watchlist and job store: what packages/db does, without a database.
function world(pages: Record<string, Page>, watches: Watch[]) {
  const web = fakeWeb(pages);
  const jobs: DedupeCandidate[] = [];
  const recorded: { watchId: string; result: PollResult; next: NextState }[] = [];
  const g = fakeGuard();
  const lease = fakeLease();
  const deps: PollDeps = {
    ...web.deps,
    guard: g.guard,
    store: {
      due: async (now) => watches.filter((w) => w.nextPollAt <= now),
      candidates: async () => structuredClone(jobs),
      save: async ({ fields, source, mergeInto }): Promise<SaveResult> => {
        const existing = jobs.find((j) => j.jobId === mergeInto);
        if (existing) {
          existing.sources.push(source);
          return { status: "merged", jobId: existing.jobId };
        }
        const jobId = `job-${jobs.length + 1}`;
        jobs.push({
          jobId,
          company: fields.company,
          title: fields.title,
          location: fields.location,
          description: fields.description,
          sources: [source],
        });
        return { status: "created", jobId };
      },
      record: async (w, _now, result, next) => {
        recorded.push({ watchId: w.id, result, next });
        Object.assign(w, {
          ...next,
          consecutiveFailures: next.consecutiveFailures,
        });
      },
      preferences: async () => PREFS,
      lease: lease.port,
    },
  };
  return { deps, jobs, recorded, pages, asked: web.asked, g, lease };
}

// The board-poll lease in memory (NS-356): `holder` is who holds it now; `others` marks a lease
// another process holds, and `lapseAfter` lets it go to another holder after that many takes.
function fakeLease() {
  const state = { holder: null as string | null, takes: 0, released: [] as string[] };
  let lapseAfter = Number.POSITIVE_INFINITY;
  const port: PollDeps["store"]["lease"] = {
    take: async (holder) => {
      state.takes++;
      if (state.takes > lapseAfter) state.holder = "another-process";
      if (state.holder !== null && state.holder !== holder) return false;
      state.holder = holder;
      return true;
    },
    release: async (holder) => {
      state.released.push(holder);
      if (state.holder === holder) state.holder = null;
    },
  };
  return {
    port,
    state,
    heldElsewhere: () => (state.holder = "another-process"),
    lapseAfterTakes: (n: number) => (lapseAfter = n),
  };
}

const exporter = new InMemorySpanExporter();
beforeAll(() => {
  trace.setGlobalTracerProvider(
    new BasicTracerProvider({ spanProcessors: [new SimpleSpanProcessor(exporter)] }),
  );
});
beforeEach(() => exporter.reset());

describe("pollDue", () => {
  it("saves every posting on a board's first poll and schedules the next by tier", async () => {
    const w = world({ [GH]: { body: { jobs: [ghJob(1), ghJob(2)] } } }, [watch({})]);
    const summary = await pollDue(w.deps, T0);
    expect(summary).toEqual({ boards: 1, added: 2, failed: 0, quarantined: 0 });
    expect(w.jobs.map((j) => j.title)).toEqual(["Engineer 1", "Engineer 2"]);
    expect(w.recorded[0]).toEqual({
      watchId: "w-globex",
      result: { outcome: "ok", seen: 2, added: 2, failed: 0, errorName: null },
      next: { nextPollAt: at(10), status: "ok", consecutiveFailures: 0, consecutiveEmpty: 0 },
    });
  });

  it("one pass over several boards reads the stored jobs once", async () => {
    const w = world(
      {
        [GH]: { body: { jobs: [ghJob(1)] } },
        [LEVER]: { body: [] },
      },
      [watch({}), watch({ id: "w-initech", ats: "lever", board: "initech" })],
    );
    let reads = 0;
    const read = w.deps.store.candidates;
    w.deps.store.candidates = async () => {
      reads++;
      return read();
    };
    await pollDue(w.deps, T0);
    expect(reads).toBe(1);
  });

  it("a posting a later board lists is not saved again when an earlier board saved it that pass", async () => {
    // Two watches of one board: the second reads the same postings the first just saved.
    const w = world({ [GH]: { body: { jobs: [ghJob(1), ghJob(2)] } } }, [
      watch({}),
      watch({ id: "w-globex-again" }),
    ]);
    // A store whose read never shows this pass's saves: only the pass's own memory can dedupe.
    w.deps.store.candidates = async () => [];
    const summary = await pollDue(w.deps, T0);
    expect(summary.added).toBe(2);
    expect(w.jobs).toHaveLength(2);
  });

  it("a stored-jobs read that fails fails that board and is tried again for the next", async () => {
    const w = world(
      {
        [GH]: { body: { jobs: [ghJob(1)] } },
        [LEVER]: { body: [] },
      },
      [watch({}), watch({ id: "w-initech", ats: "lever", board: "initech" })],
    );
    let reads = 0;
    const read = w.deps.store.candidates;
    w.deps.store.candidates = async () => {
      reads++;
      if (reads === 1) throw new Error("database down");
      return read();
    };
    const summary = await pollDue(w.deps, T0);
    expect(reads).toBe(2);
    expect(w.recorded.map((r) => r.result.outcome)).toEqual(["failed", "ok"]);
    expect(summary.failed).toBe(1);
  });

  it("polling the same board twice adds nothing the second time", async () => {
    const w = world({ [GH]: { body: { jobs: [ghJob(1), ghJob(2)] } } }, [watch({})]);
    await pollDue(w.deps, T0);
    const second = await pollDue(w.deps, at(10));
    expect(second.added).toBe(0);
    expect(w.jobs).toHaveLength(2);
    expect(w.recorded[1]?.result).toEqual({
      outcome: "ok",
      seen: 2,
      added: 0,
      failed: 0,
      errorName: null,
    });
  });

  it("a posting first added from a pasted link is not added again from its board", async () => {
    const w = world({ [GH]: { body: { jobs: [ghJob(7)] } } }, [watch({})]);
    w.jobs.push({
      jobId: "pasted",
      // Different words and link, same ATS posting id: only the id can match them.
      company: "Globex Inc",
      title: "Senior Engineer",
      location: "Elsewhere",
      description: null,
      sources: [
        {
          url: "https://globex.example.com/careers?gh_jid=7",
          ats: "greenhouse",
          atsPostingId: "7",
        },
      ],
    });
    expect((await pollDue(w.deps, T0)).added).toBe(0);
    expect(w.jobs).toHaveLength(1);
  });

  it("a SmartRecruiters posting pasted with its title in the link is matched by id, not added twice", async () => {
    const SR = "https://api.smartrecruiters.com/v1/companies/Acme/postings?limit=100";
    const w = world({ [SR]: { body: { content: [{ id: "744000012345678", name: "SRE" }] } } }, [
      watch({ id: "w-acme", ats: "smartrecruiters", board: "Acme" }),
    ]);
    w.jobs.push({
      jobId: "pasted",
      company: null,
      title: "Site Reliability Engineer",
      location: null,
      description: null,
      sources: [
        {
          url: "https://jobs.smartrecruiters.com/Acme/744000012345678-site-reliability-engineer",
          ats: "smartrecruiters",
          atsPostingId: "744000012345678",
        },
      ],
    });
    expect((await pollDue(w.deps, T0)).added).toBe(0);
  });

  it("one posting that can't be saved is counted, and the board's other postings still save", async () => {
    const w = world({ [GH]: { body: { jobs: [ghJob(1), ghJob(2), ghJob(3)] } } }, [watch({})]);
    const save = w.deps.store.save;
    w.deps.store.save = async (input) => {
      if (input.fields.title === "Engineer 2")
        throw Object.assign(new Error("x"), { name: "CheckViolation" });
      return save(input);
    };
    const summary = await pollDue(w.deps, T0);
    // The board read fine, so it isn't a failed board; the posting it couldn't save is counted
    // for the worker's letter (#794 R8).
    expect(summary).toEqual({ boards: 1, added: 2, failed: 0, quarantined: 0, saveFailed: 1 });
    expect(w.recorded[0]?.result).toEqual({
      outcome: "ok",
      seen: 3,
      added: 2,
      failed: 1,
      errorName: "CheckViolation",
    });
    expect(w.recorded[0]?.next.status).toBe("ok");
  });

  it("when every new posting fails to save (the database is down), the board fails", async () => {
    const w = world({ [GH]: { body: { jobs: [ghJob(1), ghJob(2)] } } }, [watch({})]);
    w.deps.store.save = async () => {
      throw Object.assign(new Error("x"), { name: "DbDown" });
    };
    const summary = await pollDue(w.deps, T0);
    expect([summary.failed, summary.saveFailed]).toEqual([1, 2]);
    expect(w.recorded[0]?.result).toEqual({
      outcome: "failed",
      seen: 2,
      added: 0,
      failed: 2,
      errorName: "DbDown",
    });
  });

  it("polls only boards that are due", async () => {
    const w = world({ [GH]: { body: { jobs: [] } }, [LEVER]: { body: [] } }, [
      watch({}),
      watch({ id: "w-initech", ats: "lever", board: "initech", nextPollAt: at(5) }),
    ]);
    await pollDue(w.deps, T0);
    expect(w.asked).toEqual([GH]);
  });

  it("a failing board backs off, and the other boards still poll in the same pass", async () => {
    const w = world({ [GH]: { status: 503, body: "busy" }, [LEVER]: { body: [] } }, [
      watch({}),
      watch({ id: "w-initech", ats: "lever", board: "initech", tier: 2 }),
    ]);
    const summary = await pollDue(w.deps, T0);
    expect(summary).toEqual({ boards: 2, added: 0, failed: 1, quarantined: 0 });
    expect(w.recorded.map((r) => [r.watchId, r.result.outcome, r.next.status])).toEqual([
      ["w-globex", "failed", "backing_off"],
      ["w-initech", "ok", "ok"],
    ]);
    expect(w.recorded[0]?.result.errorName).toBe("BoardUnavailable");
  });
});

describe("kill switches and breakers (RES-002, RES-008)", () => {
  const two = () => [
    watch({}),
    watch({ id: "w-initech", ats: "lever", board: "initech", tier: 2 }),
  ];

  it("a board whose source switch is off is not fetched or recorded, and other ATSs still poll", async () => {
    const w = world({ [GH]: { body: { jobs: [ghJob(1)] } }, [LEVER]: { body: [] } }, two());
    w.g.off.add("source:greenhouse");
    const summary = await pollDue(w.deps, T0);
    expect(w.asked).toEqual([LEVER]);
    expect(w.recorded.map((r) => r.watchId)).toEqual(["w-initech"]);
    expect(summary.paused).toBe(1);
    expect(w.jobs).toHaveLength(0);
  });

  it("a board whose breaker refuses the call is not fetched or recorded, so it stays due", async () => {
    const w = world({ [GH]: { body: { jobs: [ghJob(1)] } }, [LEVER]: { body: [] } }, two());
    w.g.decisions.set("source:greenhouse", { allowed: false, retryAt: at(1), lastError: "Error" });
    const summary = await pollDue(w.deps, T0);
    expect(w.asked).toEqual([LEVER]);
    expect(w.recorded.map((r) => r.watchId)).toEqual(["w-initech"]);
    expect(summary.paused).toBe(1);
  });

  it("a board read reports success to its ATS's breaker, and a failed read reports its error name", async () => {
    const w = world({ [GH]: { status: 503, body: "busy" }, [LEVER]: { body: [] } }, two());
    await pollDue(w.deps, T0);
    expect(w.g.reports).toEqual([
      {
        dependency: "source:greenhouse",
        outcome: { ok: false, error: "BoardUnavailable" },
        probeToken: null,
      },
      { dependency: "source:lever", outcome: { ok: true }, probeToken: null },
    ]);
  });

  it("postings that fail to save don't count against the ATS: the read reports success", async () => {
    const w = world({ [GH]: { body: { jobs: [ghJob(1)] } } }, [watch({})]);
    w.deps.store.save = async () => {
      throw new Error("database down");
    };
    await pollDue(w.deps, T0);
    expect(w.recorded[0]?.result.outcome).toBe("failed");
    expect(w.g.reports).toEqual([
      { dependency: "source:greenhouse", outcome: { ok: true }, probeToken: null },
    ]);
  });

  it("a probe passes its token back with the outcome", async () => {
    const w = world({ [GH]: { body: { jobs: [] } } }, [watch({})]);
    w.g.decisions.set("source:greenhouse", { allowed: true, probe: true, probeToken: "tok-1" });
    await pollDue(w.deps, T0);
    expect(w.g.reports).toEqual([
      { dependency: "source:greenhouse", outcome: { ok: true }, probeToken: "tok-1" },
    ]);
  });

  it("when the switch or breaker can't be checked, no board is read (fail safe)", async () => {
    const w = world({ [GH]: { body: { jobs: [ghJob(1)] } }, [LEVER]: { body: [] } }, two());
    w.g.breakAll();
    const summary = await pollDue(w.deps, T0);
    expect(w.asked).toEqual([]);
    expect(w.recorded).toEqual([]);
    expect(summary).toEqual({ boards: 2, added: 0, failed: 0, quarantined: 0, paused: 2 });
  });

  it("a breaker report that throws still records the board's result", async () => {
    const w = world({ [GH]: { body: { jobs: [ghJob(1)] } } }, [watch({})]);
    w.deps.guard.report = async () => {
      throw new Error("database down");
    };
    await pollDue(w.deps, T0);
    expect(w.recorded.map((r) => r.result.outcome)).toEqual(["ok"]);
    expect(w.jobs).toHaveLength(1);
  });

  // NS-260: Workday boards are read now, behind the same switch and breaker as the others.
  it("a Workday watch is read behind source:workday's switch and breaker", async () => {
    const wd = "https://initech.wd5.myworkdayjobs.com/wday/cxs/initech/Careers/jobs";
    const w = world(
      {
        [wd]: {
          body: {
            jobPostings: [{ title: "Engineer", externalPath: "/job/Remote/Engineer_R-1001" }],
          },
        },
      },
      [watch({ ats: "workday", board: "initech.wd5/Careers" })],
    );
    await pollDue(w.deps, T0);
    expect([w.g.reports.map((r) => r.dependency), w.recorded.map((r) => r.result.outcome)]).toEqual(
      [["source:workday"], ["ok"]],
    );
    expect(w.jobs).toHaveLength(1);
  });
});

describe("pollDue for the HN Who is hiring? thread (NS-282)", () => {
  const SEARCH =
    "https://hn.algolia.com/api/v1/search_by_date?tags=story,author_whoishiring&hitsPerPage=20";
  const ITEM = "https://hn.algolia.com/api/v1/items/900000002";
  const pages = {
    [SEARCH]: {
      body: {
        hits: [
          {
            objectID: "900000002",
            title: "Ask HN: Who is hiring? (December 2025)",
            created_at_i: 1,
          },
        ],
      },
    },
    [ITEM]: {
      body: {
        id: 900000002,
        children: [
          { id: 1001, type: "comment", author: "a", text: "Globex | Backend Engineer | Remote" },
          { id: 1003, type: "comment", author: "b", text: "Initech | Data Scientist | Austin, TX" },
        ],
      },
    },
  };
  const hn = () =>
    watch({
      id: "w-hn",
      ats: "hn_hiring",
      board: "whoishiring",
      url: "https://news.ycombinator.com/submitted?id=whoishiring",
    });

  it("saves each posting behind source:hn_hiring's switch and breaker, with no ATS", async () => {
    const w = world(pages, [hn()]);
    await pollDue(w.deps, T0);
    expect([w.g.reports.map((r) => r.dependency), w.recorded.map((r) => r.result.outcome)]).toEqual(
      [["source:hn_hiring"], ["ok"]],
    );
    expect(w.jobs.map((j) => [j.company, j.title, j.sources[0]?.ats])).toEqual([
      ["Globex", "Backend Engineer", null],
      ["Initech", "Data Scientist", null],
    ]);
  });

  it("polling the thread twice adds nothing the second time", async () => {
    const w = world(pages, [hn()]);
    await pollDue(w.deps, T0);
    w.recorded.length = 0;
    await pollDue(w.deps, at(120));
    expect([w.jobs.length, w.recorded[0]?.result.added]).toEqual([2, 0]);
  });

  it("merges a posting into the saved job it duplicates (SRC-006) instead of adding it", async () => {
    const w = world(pages, [hn()]);
    w.jobs.push({
      jobId: "job-saved",
      company: "Globex",
      title: "Backend Engineer",
      location: "Remote",
      description: "Globex | Backend Engineer | Remote",
      sources: [
        { url: "https://boards.greenhouse.io/globex/jobs/1", ats: "greenhouse", atsPostingId: "1" },
      ],
    });
    await pollDue(w.deps, T0);
    expect(w.jobs.find((j) => j.jobId === "job-saved")?.sources.map((src) => src.url)).toEqual([
      "https://boards.greenhouse.io/globex/jobs/1",
      "https://news.ycombinator.com/item?id=1001",
    ]);
    expect(w.jobs).toHaveLength(2);
  });

  it("never counts the thread as gone when Algolia answers 404 (NS-357)", async () => {
    const w = world({ [SEARCH]: { status: 404, body: "not found" } }, [
      { ...hn(), consecutiveFailures: 1 },
    ]);
    await pollDue(w.deps, T0);
    expect(w.recorded.map((r) => r.next.status)).toEqual(["backing_off"]);
  });

  it("still counts Algolia's 404 against source:hn_hiring's breaker (NS-357)", async () => {
    const w = world({ [SEARCH]: { status: 404, body: "not found" } }, [hn()]);
    await pollDue(w.deps, T0);
    expect(w.g.reports.map((r) => r.outcome.ok)).toEqual([false]);
  });

  it("isn't fetched while source:hn_hiring is switched off", async () => {
    const w = world(pages, [hn()]);
    w.g.off.add("source:hn_hiring");
    await pollDue(w.deps, T0);
    expect([w.asked, w.jobs]).toEqual([[], []]);
  });
});

describe("pollDue for an RSS, Atom or JSON Feed (NS-282 slice 2)", () => {
  const FEED = "https://jobs.example.com/feed.xml";
  const pages = {
    [FEED]: {
      contentType: "application/rss+xml",
      body: `<rss version="2.0"><channel><title>Jobs</title>
        <item><title>Globex: Backend Engineer</title><link>https://jobs.example.com/p/1</link></item>
        <item><title>We're hiring</title><link>https://jobs.example.com/p/2</link></item>
      </channel></rss>`,
    },
  };
  const feed = () => watch({ id: "w-feed", ats: "feed", board: FEED, url: FEED });

  it("saves each item behind source:feed's switch and breaker, with no ATS", async () => {
    const w = world(pages, [feed()]);
    await pollDue(w.deps, T0);
    expect([w.g.reports.map((r) => r.dependency), w.recorded.map((r) => r.result.outcome)]).toEqual(
      [["source:feed"], ["ok"]],
    );
    expect(w.jobs.map((j) => [j.company, j.title, j.sources[0]?.ats])).toEqual([
      ["Globex", "Backend Engineer", null],
      [null, null, null],
    ]);
  });

  it("polling the feed twice adds nothing the second time", async () => {
    const w = world(pages, [feed()]);
    await pollDue(w.deps, T0);
    w.recorded.length = 0;
    await pollDue(w.deps, at(120));
    expect([w.jobs.length, w.recorded[0]?.result.added]).toEqual([2, 0]);
  });

  it("isn't fetched while source:feed is switched off", async () => {
    const w = world(pages, [feed()]);
    w.g.off.add("source:feed");
    await pollDue(w.deps, T0);
    expect([w.asked, w.jobs]).toEqual([[], []]);
  });
});

describe("nextState", () => {
  it("doubles the interval per consecutive failure, capped at 6 hours, until it is quarantined", () => {
    const minutes = [0, 1, 2, 3].map((failures) => {
      const next = nextState(watch({ tier: 3, consecutiveFailures: failures }), false, T0);
      return (next.nextPollAt.getTime() - T0.getTime()) / 60_000;
    });
    expect(minutes).toEqual([120, 240, 360, 360]);
  });

  it("probes a board a day after it is quarantined, and a week after when it was gone (NS-374 item 33)", () => {
    const wait = (next: NextState) => (next.nextPollAt.getTime() - T0.getTime()) / 60_000;
    expect([
      wait(nextState(watch({ consecutiveFailures: 4 }), false, T0)),
      wait(nextState(watch({ consecutiveFailures: 1 }), false, T0, false, true)),
    ]).toEqual([QUARANTINE_PROBE_MINUTES, GONE_PROBE_MINUTES]);
  });

  it("keeps a quarantined board quarantined when its probe fails, and waits as long again", () => {
    const q = watch({ status: "quarantined", consecutiveFailures: 5 });
    expect([
      nextState(q, false, T0),
      nextState({ ...q, consecutiveFailures: 2 }, false, T0, false, true).nextPollAt,
    ]).toEqual([
      {
        nextPollAt: at(QUARANTINE_PROBE_MINUTES),
        status: "quarantined",
        consecutiveFailures: 6,
        consecutiveEmpty: 0,
      },
      at(GONE_PROBE_MINUTES),
    ]);
  });

  it("puts a quarantined board back to ok when its probe works", () => {
    expect(
      nextState(watch({ tier: 2, status: "quarantined", consecutiveFailures: 6 }), true, T0),
    ).toEqual({ nextPollAt: at(20), status: "ok", consecutiveFailures: 0, consecutiveEmpty: 0 });
  });

  it("quarantines a board gone for good on its second failure in a row, not its first (NS-357)", () => {
    expect([
      nextState(watch({ consecutiveFailures: 0 }), false, T0, false, true).status,
      nextState(watch({ consecutiveFailures: 1 }), false, T0, false, true).status,
    ]).toEqual(["backing_off", "quarantined"]);
  });

  it("quarantines a board on its fifth consecutive failure", () => {
    expect(nextState(watch({ consecutiveFailures: 3 }), false, T0)).toMatchObject({
      status: "backing_off",
      consecutiveFailures: 4,
    });
    expect(nextState(watch({ consecutiveFailures: 4 }), false, T0)).toMatchObject({
      status: "quarantined",
      consecutiveFailures: 5,
    });
  });

  it("a success clears the failures and returns to the tier's cadence", () => {
    expect(nextState(watch({ tier: 2, consecutiveFailures: 3 }), true, T0)).toEqual({
      nextPollAt: at(20),
      status: "ok",
      consecutiveFailures: 0,
      consecutiveEmpty: 0,
    });
  });

  it("counts an OK poll with no postings toward the empty streak (NS-356)", () => {
    expect(nextState(watch({ consecutiveEmpty: 2 }), true, T0, true).consecutiveEmpty).toBe(3);
  });

  it("starts the empty streak again on a poll with postings or a failure", () => {
    const w = watch({ consecutiveEmpty: 4 });
    expect([
      nextState(w, true, T0, false).consecutiveEmpty,
      nextState(w, false, T0, true).consecutiveEmpty,
    ]).toEqual([0, 0]);
  });
});

describe("one board poll at a time (NS-356)", () => {
  it("reads nothing and says busy while another process holds the lease", async () => {
    const w = world({ [GH]: { body: { jobs: [ghJob(1)] } } }, [watch({})]);
    w.lease.heldElsewhere();
    const summary = await pollDue(w.deps, T0);
    expect([summary, w.asked, w.recorded]).toEqual([
      { boards: 0, added: 0, failed: 0, quarantined: 0, busy: true },
      [],
      [],
    ]);
  });

  it("gives the lease back when the pass ends, so the next pass reads", async () => {
    const w = world({ [GH]: { body: { jobs: [ghJob(1)] } } }, [watch({})]);
    await pollDue(w.deps, T0);
    expect([w.lease.state.holder, w.lease.state.released.length]).toEqual([null, 1]);
  });

  it("gives the lease back when the pass throws", async () => {
    const w = world({ [GH]: { body: { jobs: [ghJob(1)] } } }, [watch({})]);
    w.deps.store.due = async () => {
      throw new Error("database down");
    };
    await expect(pollDue(w.deps, T0)).rejects.toThrow("database down");
    expect([w.lease.state.holder, w.lease.state.released.length]).toEqual([null, 1]);
  });

  it("stops before the next board when its lease went to another pass", async () => {
    const w = world({ [GH]: { body: { jobs: [ghJob(1)] } } }, [
      watch({}),
      watch({ id: "w-second" }),
    ]);
    // The first take starts the pass; the renewal before the second board finds another holder.
    w.lease.lapseAfterTakes(1);
    const summary = await pollDue(w.deps, T0);
    expect([summary.busy, summary.boards, w.recorded.map((r) => r.watchId)]).toEqual([
      true,
      1,
      ["w-globex"],
    ]);
  });

  it("fails the pass and reads nothing when the lease can't be read", async () => {
    const w = world({ [GH]: { body: { jobs: [ghJob(1)] } } }, [watch({})]);
    w.deps.store.lease.take = async () => {
      throw new Error("database down");
    };
    await expect(pollDue(w.deps, T0)).rejects.toThrow("database down");
    expect([w.asked, w.recorded]).toEqual([[], []]);
  });

  it("records the lease on the pass's span, and a release that failed by its error's name", async () => {
    const w = world({ [GH]: { body: { jobs: [ghJob(1)] } } }, [watch({})]);
    w.deps.store.lease.release = async () => {
      throw new TypeError("connection reset");
    };
    await pollDue(w.deps, T0);
    const pass = exporter.getFinishedSpans().find((s) => s.name === "source.poll_pass");
    expect([
      pass?.attributes["source.lease"],
      pass?.attributes["source.lease_release_failed"],
    ]).toEqual(["taken", "TypeError"]);
  });

  it("marks a pass refused at the lease busy on its span", async () => {
    const w = world({ [GH]: { body: { jobs: [ghJob(1)] } } }, [watch({})]);
    w.lease.heldElsewhere();
    await pollDue(w.deps, T0);
    const pass = exporter.getFinishedSpans().find((s) => s.name === "source.poll_pass");
    expect(pass?.attributes["source.lease"]).toBe("busy");
  });

  it("records a board's empty streak when it answers with no postings", async () => {
    const w = world({ [GH]: { body: { jobs: [] } } }, [watch({ consecutiveEmpty: 4 })]);
    await pollDue(w.deps, T0);
    expect(w.recorded[0]?.next.consecutiveEmpty).toBe(5);
  });
});

describe("freshness SLO (SRC-012, simulated clock)", () => {
  it("a posting that appears on a tier-1 board is stored within 11 minutes", async () => {
    const w = world({ [GH]: { body: { jobs: [] } } }, [watch({})]);
    let storedAt: number | null = null;
    // `jobs run` ticks once a minute; the posting goes up one minute after a poll.
    for (let minute = 0; minute <= 30 && storedAt === null; minute++) {
      if (minute === 1) w.pages[GH] = { body: { jobs: [ghJob(99)] } };
      await pollDue(w.deps, at(minute));
      if (w.jobs.length > 0) storedAt = minute;
    }
    expect(storedAt).not.toBeNull();
    expect((storedAt ?? 99) - 1).toBeLessThanOrEqual(11);
  });
});

// What a real watch id looks like: random, unrelated to the board.
const WATCH_UUID = "5b1e7c2a-0d3f-4a9b-8c6e-2f4a1b9d7e30";

describe("source.poll span", () => {
  it("records the ATS, the watch's random id, outcome and counts, never the board's name", async () => {
    const w = world({ [GH]: { body: { jobs: [ghJob(1)] } } }, [watch({ id: WATCH_UUID })]);
    await pollDue(w.deps, T0);
    const span = exporter.getFinishedSpans().find((s) => s.name === "source.poll");
    expect(span?.attributes).toMatchObject({
      "source.ats": "greenhouse",
      "source.outcome": "ok",
      "source.seen": 1,
      "source.added": 1,
    });
    // The watch id, not a hash: board names are short and public, so a hash could be reversed.
    expect(span?.attributes["source.watch_id"]).toBe(WATCH_UUID);
    expect(JSON.stringify(span?.attributes)).not.toContain("globex");
  });

  it("a board held back by its switch leaves a source.poll.paused span saying so, and no source.poll span", async () => {
    const w = world({ [GH]: { body: { jobs: [] } } }, [watch({ id: WATCH_UUID })]);
    w.g.off.add("source:greenhouse");
    await pollDue(w.deps, T0);
    const spans = exporter.getFinishedSpans();
    // The pass's own span (NS-356) ends after it; no source.poll span for the held-back board.
    expect(spans.map((s) => s.name)).toEqual(["source.poll.paused", "source.poll_pass"]);
    expect(spans[0]?.attributes).toEqual({
      "source.ats": "greenhouse",
      "source.watch_id": WATCH_UUID,
      "source.paused_by": "kill_switch",
    });
  });

  it("a board refused by its breaker is paused_by breaker", async () => {
    const w = world({ [GH]: { body: { jobs: [] } } }, [watch({})]);
    w.g.decisions.set("source:greenhouse", { allowed: false, retryAt: at(1), lastError: null });
    await pollDue(w.deps, T0);
    const span = exporter.getFinishedSpans().find((s) => s.name === "source.poll.paused");
    expect(span?.attributes["source.paused_by"]).toBe("breaker");
  });

  it("a guard that throws is paused_by guard_error with the error's name, never its message", async () => {
    const w = world({ [GH]: { body: { jobs: [] } } }, [watch({})]);
    w.g.breakAll();
    await pollDue(w.deps, T0);
    const span = exporter.getFinishedSpans().find((s) => s.name === "source.poll.paused");
    expect(span?.attributes["source.paused_by"]).toBe("guard_error");
    expect(span?.attributes["source.guard_error"]).toBe("Error");
    expect(JSON.stringify(span?.attributes)).not.toContain("database down");
  });

  it("a breaker report that throws marks the source.poll span", async () => {
    const w = world({ [GH]: { body: { jobs: [] } } }, [watch({})]);
    w.deps.guard.report = async () => {
      throw new Error("database down");
    };
    await pollDue(w.deps, T0);
    const span = exporter.getFinishedSpans().find((s) => s.name === "source.poll");
    expect(span?.attributes["source.breaker_report_failed"]).toBe(true);
  });
});

describe("the feed's words for a tier (NS-305)", () => {
  it("say how often the poller really reads each tier's boards", () => {
    const line = (tier: number) =>
      feedLine({ type: "source.watched", actor: "user", reason: "", payload: { tier } });
    const words = (minutes: number) =>
      minutes === 60 ? "checked every hour" : `checked every ${minutes} minutes`;
    expect(([1, 2, 3] as const).map(line)).toEqual(
      ([1, 2, 3] as const).map(
        (tier) => `You started watching a company's job list (${words(TIER_MINUTES[tier])})`,
      ),
    );
  });
});

// Boards Northstar found itself (NS-330 slice 3): read after Paul's, a few a pass, and only the
// postings that match him are saved. PREFS wants "Backend Engineer", remote.
describe("pollDue for boards Northstar found (NS-330)", () => {
  const found = (n: number) =>
    watch({ id: `w-found-${String(n)}`, board: `found${String(n)}`, tier: 3, origin: "northstar" });
  const boardUrl = (board: string) =>
    `https://boards-api.greenhouse.io/v1/boards/${board}/jobs?content=true&pay_transparency=true`;

  it("reads Paul's due boards first, then at most FOUND_POLLS_PER_PASS found ones", async () => {
    const many = Array.from({ length: FOUND_POLLS_PER_PASS + 3 }, (_, i) => found(i));
    const pages = Object.fromEntries(
      [...many.map((w) => w.board), "globex"].map((b) => [boardUrl(b), { body: { jobs: [] } }]),
    );
    const w = world(pages, [...many, watch({})]);
    const summary = await pollDue(w.deps, T0);
    expect([summary.boards, summary.deferred, w.recorded[0]?.watchId]).toEqual([
      FOUND_POLLS_PER_PASS + 1,
      3,
      "w-globex",
    ]);
  });

  it("keeps checking other sources when a whole page of due boards is paused", async () => {
    const stopped = Array.from({ length: FOUND_POLLS_PER_PASS + 2 }, (_, i) => found(i));
    const active = watch({ id: "live", ats: "lever", board: "initech", origin: "northstar" });
    const w = world({ [LEVER]: { body: [] } }, [...stopped, active]);
    w.g.off.add("source:greenhouse");
    const summary = await pollDue(w.deps, T0);
    expect(summary.paused).toBe(stopped.length);
    expect(w.asked).toEqual([LEVER]);
    expect(w.recorded.map((r) => r.watchId)).toEqual(["live"]);
    expect(summary.deferred).toBeUndefined();
  });

  it("saves only the postings that match Paul from a found board", async () => {
    const remote = { ...ghJob(1, "Backend Engineer", "Remote") };
    const w = world(
      {
        [boardUrl("found1")]: { body: { jobs: [remote, ghJob(2, "Account Executive", "Remote")] } },
      },
      [found(1)],
    );
    await pollDue(w.deps, T0);
    expect(w.jobs.map((j) => j.title)).toEqual(["Backend Engineer"]);
  });

  it("still saves every posting from Paul's own board", async () => {
    const w = world({ [GH]: { body: { jobs: [ghJob(2, "Account Executive")] } } }, [watch({})]);
    await pollDue(w.deps, T0);
    expect(w.jobs.map((j) => j.title)).toEqual(["Account Executive"]);
  });

  it("probes a quarantined board once it is due and puts it back when it answers (NS-374 item 33)", async () => {
    const q = watch({ status: "quarantined", consecutiveFailures: 5 });
    const w = world({ [GH]: { body: { jobs: [ghJob(2, "Backend Engineer")] } } }, [q]);
    const summary = await pollDue(w.deps, T0);
    expect([summary.added, w.recorded.map((r) => r.next.status)]).toEqual([1, ["ok"]]);
  });

  it("probes at most QUARANTINE_PROBES_PER_PASS quarantined boards a pass, and counts none as newly quarantined", async () => {
    const boards = [1, 2, 3].map((n) =>
      watch({ id: `q${n}`, board: `q${n}`, status: "quarantined", consecutiveFailures: 5 }),
    );
    const w = world(
      Object.fromEntries(boards.map((b) => [boardUrl(b.board), { status: 503, body: "busy" }])),
      boards,
    );
    const summary = await pollDue(w.deps, T0);
    expect([summary.boards, summary.quarantined, w.recorded.map((r) => r.watchId)]).toEqual([
      QUARANTINE_PROBES_PER_PASS,
      0,
      ["q1", "q2"],
    ]);
  });

  it("never probes a quarantined board while its breaker holds calls back", async () => {
    const q = watch({ status: "quarantined", consecutiveFailures: 5 });
    const w = world({ [GH]: { body: { jobs: [] } } }, [q]);
    w.g.decisions.set("source:greenhouse", {
      allowed: false,
      retryAt: at(5),
      lastError: "Http503",
    });
    await pollDue(w.deps, T0);
    expect([w.asked, w.recorded]).toEqual([[], []]);
  });

  it("never probes a quarantined board while its ATS is switched off", async () => {
    const q = watch({ status: "quarantined", consecutiveFailures: 5 });
    const w = world({ [GH]: { body: { jobs: [] } } }, [q]);
    w.g.off.add("source:greenhouse");
    await pollDue(w.deps, T0);
    expect([w.asked, w.recorded]).toEqual([[], []]);
  });

  it("never counts a found board that is gone against the breaker Paul's boards share", async () => {
    const w = world({ [boardUrl("found1")]: { status: 404, body: "gone" } }, [found(1)]);
    const summary = await pollDue(w.deps, T0);
    expect([summary.failed, w.g.reports.map((r) => r.outcome.ok)]).toEqual([1, [true]]);
  });

  it("counts a found board's failures only against the found boards' own breaker", async () => {
    const w = world({ [boardUrl("found1")]: { status: 503, body: "busy" } }, [found(1)]);
    await pollDue(w.deps, T0);
    expect(w.g.reports.map((r) => [r.dependency, r.outcome.ok])).toEqual([
      ["source:greenhouse:found", false],
    ]);
  });

  it("holds found boards back when their breaker is open, but still reads Paul's", async () => {
    const w = world(
      { [GH]: { body: { jobs: [] } }, [boardUrl("found1")]: { body: { jobs: [] } } },
      [found(1), watch({})],
    );
    w.g.decisions.set("source:greenhouse:found", {
      allowed: false,
      retryAt: at(5),
      lastError: "Http503",
    });
    const summary = await pollDue(w.deps, T0);
    expect([summary.paused, w.recorded.map((r) => r.watchId)]).toEqual([1, ["w-globex"]]);
  });

  it("quarantines a board that answers 404 on its second failure in a row, and only backs off one that answers 503 (NS-357)", async () => {
    const gone = world({ [GH]: { status: 404, body: "gone" } }, [
      watch({ consecutiveFailures: 1 }),
    ]);
    const blip = world({ [GH]: { status: 404, body: "gone" } }, [watch({})]);
    const busy = world({ [GH]: { status: 503, body: "busy" } }, [
      watch({ consecutiveFailures: 1 }),
    ]);
    await pollDue(gone.deps, T0);
    await pollDue(blip.deps, T0);
    await pollDue(busy.deps, T0);
    expect(
      [gone, blip, busy].map((w) =>
        w.recorded.map((r) => [r.next.status, r.next.consecutiveFailures]),
      ),
    ).toEqual([[["quarantined", 2]], [["backing_off", 1]], [["backing_off", 2]]]);
  });

  it("never counts Paul's own board that is gone against its breaker (Paul, 2026-12-09)", async () => {
    const w = world({ [GH]: { status: 404, body: "gone" } }, [watch({})]);
    await pollDue(w.deps, T0);
    expect(w.g.reports.map((r) => r.outcome.ok)).toEqual([true]);
  });

  it("still counts Paul's own board's 503 against its breaker", async () => {
    const w = world({ [GH]: { status: 503, body: "down" } }, [watch({})]);
    await pollDue(w.deps, T0);
    expect(w.g.reports.map((r) => r.outcome.ok)).toEqual([false]);
  });
});

// NS-374 item 30: SmartRecruiters' and Workday's lists give no description, so the poll reads one
// posting's details before it saves it, within a limit a board a pass.
describe("pollDue reads posting details for the listings that give none", () => {
  const SR = "https://api.smartrecruiters.com/v1/companies/Acme/postings?limit=100";
  const detailUrl = (id: string) =>
    `https://api.smartrecruiters.com/v1/companies/Acme/postings/${id}`;
  const srId = (n: number) => String(744000000000000 + n);
  const srList = (count: number) => ({
    body: {
      content: Array.from({ length: count }, (_, i) => ({ id: srId(i), name: `SRE ${i}` })),
    },
  });
  const srDetail = (n: number) => ({
    body: { jobAd: { sections: { qualifications: { text: `<p>Needs Go ${n}</p>` } } } },
  });
  const acme = () => watch({ id: "w-acme", ats: "smartrecruiters", board: "Acme" });

  it("saves a new posting with the description its details give", async () => {
    const w = world({ [SR]: srList(1), [detailUrl(srId(0))]: srDetail(0) }, [acme()]);
    await pollDue(w.deps, T0);
    expect(w.jobs.map((j) => j.description)).toEqual(["Needs Go 0"]);
  });

  it("never reads details for a posting already saved", async () => {
    const w = world({ [SR]: srList(1), [detailUrl(srId(0))]: srDetail(0) }, [acme()]);
    await pollDue(w.deps, T0);
    w.asked.length = 0;
    await pollDue(w.deps, at(60));
    expect(w.asked).toEqual([SR]);
  });

  it("reads at most MAX_DETAIL_READS a board a pass and leaves the rest for the next poll", async () => {
    const count = MAX_DETAIL_READS + 3;
    const pages: Record<string, Page> = { [SR]: srList(count) };
    for (let n = 0; n < count; n++) pages[detailUrl(srId(n))] = srDetail(n);
    const w = world(pages, [acme()]);
    await pollDue(w.deps, T0);
    const first = w.jobs.length;
    await pollDue(w.deps, at(60));
    expect([first, w.jobs.length, w.jobs.every((j) => j.description !== null)]).toEqual([
      MAX_DETAIL_READS,
      count,
      true,
    ]);
  });

  it("after one details read fails, saves that posting and the board's other new ones without a description", async () => {
    const w = world(
      { [SR]: srList(3), [detailUrl(srId(1))]: srDetail(1), [detailUrl(srId(2))]: srDetail(2) },
      [acme()],
    );
    await pollDue(w.deps, T0);
    const detailAsks = w.asked.filter((u) => u !== SR);
    expect([w.jobs.map((j) => j.description), detailAsks]).toEqual([
      [null, null, null],
      [detailUrl(srId(0))],
    ]);
  });

  it("reports only the board read to the breaker, never a details read", async () => {
    const w = world({ [SR]: srList(2) }, [acme()]);
    await pollDue(w.deps, T0);
    expect(w.g.reports.map((r) => [r.dependency, r.outcome.ok])).toEqual([
      ["source:smartrecruiters", true],
    ]);
  });

  it("puts the details counts on the source.poll span", async () => {
    const w = world({ [SR]: srList(2), [detailUrl(srId(0))]: srDetail(0) }, [acme()]);
    await pollDue(w.deps, T0);
    const span = exporter.getFinishedSpans().find((s) => s.name === "source.poll");
    expect(span?.attributes).toMatchObject({
      "source.details_read": 1,
      "source.details_failed": 1,
      "source.deferred": 0,
      "source.details_error": "DetailUnavailable",
    });
  });

  it("reads no details for a listing that gives a description", async () => {
    const w = world({ [GH]: { body: { jobs: [ghJob(1)] } } }, [watch({})]);
    await pollDue(w.deps, T0);
    expect(w.asked).toEqual([GH]);
  });
});

describe("pollDue's lease and found boards while reading details (NS-374 item 30)", () => {
  const SR = "https://api.smartrecruiters.com/v1/companies/Acme/postings?limit=100";
  const srList = (count: number, from = 0) => ({
    body: {
      content: Array.from({ length: count }, (_, i) => ({
        id: String(744000000000000 + from + i),
        name: `Site Reliability Engineer ${from + i}`,
      })),
    },
  });
  const srDetails = (count: number) =>
    Object.fromEntries(
      Array.from({ length: count }, (_, i) => [
        `https://api.smartrecruiters.com/v1/companies/Acme/postings/${744000000000000 + i}`,
        { body: { jobAd: { sections: { qualifications: { text: "<p>Go</p>" } } } } },
      ]),
    );

  it("renews the lease before each details read and stops the board once another pass holds it", async () => {
    const w = world({ [SR]: srList(5), ...srDetails(5) }, [
      watch({ id: "w-acme", ats: "smartrecruiters", board: "Acme" }),
      watch({ id: "w-globex" }),
    ]);
    // The pass's first take, then two renewals before details reads; the third is refused.
    w.lease.lapseAfterTakes(3);
    const summary = await pollDue(w.deps, T0);
    expect([w.jobs.length, summary.busy, w.recorded.map((r) => r.watchId)]).toEqual([
      2,
      true,
      ["w-acme"],
    ]);
  });

  it("reads one page of a found board's listing, so found boards cost what they did", async () => {
    const pages: Record<string, Page> = {
      [SR]: srList(100),
      [`${SR}&offset=100`]: srList(100, 100),
    };
    const w = world(pages, [
      watch({ id: "w-acme", ats: "smartrecruiters", board: "Acme", origin: "northstar" }),
    ]);
    await pollDue(w.deps, T0);
    expect(w.asked.filter((u) => u.startsWith(SR))).toEqual([SR]);
  });
});

describe("pollDue closes saved jobs a complete listing leaves out (NS-426)", () => {
  type Call = Parameters<NonNullable<PollDeps["store"]["listing"]>>[1];
  const withListing = (w: ReturnType<typeof world>, fail = false) => {
    const calls: Call[] = [];
    w.deps.store.listing = async (_watch, input) => {
      calls.push(input);
      if (fail) throw new Error("database down");
      return { closed: 0, reopened: 0, marked: 0, failed: 0 };
    };
    return calls;
  };

  it("hands a complete read's links and ids to the closure step under the board's prefix", async () => {
    const w = world({ [GH]: { body: { jobs: [ghJob(1), ghJob(2)] } } }, [watch({})]);
    const calls = withListing(w);
    await pollDue(w.deps, T0);
    expect(calls).toEqual([
      {
        postingPrefix: "https://boards.greenhouse.io/globex/jobs/",
        seen: {
          urls: new Set([
            "https://boards.greenhouse.io/globex/jobs/1",
            "https://boards.greenhouse.io/globex/jobs/2",
          ]),
          atsIds: new Set(["1", "2"]),
        },
        now: T0,
      },
    ]);
  });

  it("never judges saved jobs from a read that dropped a posting", async () => {
    const w = world({ [GH]: { body: { jobs: [ghJob(1), { id: "x" }] } } }, [watch({})]);
    const calls = withListing(w);
    await pollDue(w.deps, T0);
    expect(calls).toEqual([]);
  });

  it("never judges saved jobs from a board that failed", async () => {
    const w = world({ [GH]: { status: 503, body: "busy" } }, [watch({})]);
    const calls = withListing(w);
    await pollDue(w.deps, T0);
    expect(calls).toEqual([]);
  });

  it("never judges saved jobs once the lease can't be renewed before the closure step", async () => {
    const w = world({ [GH]: { body: { jobs: [ghJob(1)] } } }, [watch({})]);
    const calls = withListing(w);
    // The first take starts the pass; the next, right before the closure step, finds it gone.
    w.lease.lapseAfterTakes(1);
    const summary = await pollDue(w.deps, T0);
    expect([calls, summary.busy]).toEqual([[], true]);
  });

  it("keeps the board's poll ok when the closure step fails", async () => {
    const w = world({ [GH]: { body: { jobs: [ghJob(1)] } } }, [watch({})]);
    withListing(w, true);
    const summary = await pollDue(w.deps, T0);
    expect([summary.failed, w.recorded[0]?.result.outcome]).toEqual([0, "ok"]);
  });
});

it.each([true, false])(
  "tracks both channels for one requisition, feed first = %s",
  async (first) => {
    const url = "https://jobs.example.com/feed";
    const watches = [watch({}), watch({ id: "feed", ats: "feed", board: url, url })];
    const w = world(
      {
        [GH]: { body: { jobs: [ghJob(1)] } },
        [url]: {
          body: {
            version: "https://jsonfeed.org/version/1",
            items: [
              {
                title: "Engineer at Globex",
                url: "https://job-boards.greenhouse.io/globex/jobs/1?utm_source=feed",
              },
            ],
          },
        },
      },
      first ? watches.reverse() : watches,
    );
    const seen: string[] = [];
    w.deps.store.observe = async (channel, ids) => {
      seen.push(...ids.map((id) => `${channel}:${id}`));
    };
    await pollDue(w.deps, T0);
    await pollDue(w.deps, at(20));
    expect(w.jobs).toHaveLength(1);
    expect(seen.sort()).toEqual(["direct:job-1", "direct:job-1", "feed:job-1", "feed:job-1"]);
  },
);

it("marks undated inventory as backlog and reports dropped records without using edit dates", async () => {
  const undated = { ...ghJob(1), first_published: undefined, updated_at: T0.toISOString() };
  const w = world({ [GH]: { body: { jobs: [undated, { id: "invalid" }] } } }, [watch({})]);
  const save = w.deps.store.save;
  const saved: Array<{ backlog?: boolean; postedAt: Date | null }> = [];
  w.deps.store.save = async (input) => {
    saved.push(input.fields);
    return save(input);
  };
  await pollDue(w.deps, T0);
  expect(saved).toMatchObject([{ backlog: true, postedAt: null }]);
  expect(w.recorded[0]?.result.dropped).toBe(1);
});
