import type { CallDecision, CallOutcome } from "@northstar/domain";
import { describe, expect, it } from "vitest";
import { PREFS } from "../fit/test/sample.js";
import { CRAWL_SOURCE } from "./common-crawl.js";
import type { BoardTarget } from "./detect.js";
import {
  DISCOVERY_SOURCE,
  dailyBoards,
  matchesPaul,
  SAME_ATS_GAP_MS,
  SEED_CHECKS_PER_RUN,
  type SeedDeps,
  seedBoards,
} from "./seed.js";

// Seeding boards from Common Crawl (NS-330 slice 2), on a fake index server and a fake Lever API.
// Every company and posting is invented; no test calls the network.

const CRAWL = "CC-MAIN-2026-44";
const NOW = new Date("2026-12-02T12:00:00Z");
const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

type Posting = { text: string; location?: string; workplaceType?: string };

// Lever boards by company: what each one's public API lists.
function world(opts: { companies: Record<string, Posting[] | number>; indexStatus?: number }) {
  const asked: string[] = [];
  const names = Object.keys(opts.companies);
  const fetchImpl = (async (input: string | URL | Request) => {
    const url = new URL(String(input));
    asked.push(url.toString());
    if (url.hostname === "index.commoncrawl.org") {
      if (opts.indexStatus) return new Response("busy", { status: opts.indexStatus });
      if (url.pathname === "/collinfo.json") return Response.json([{ id: CRAWL }]);
      const isLever = url.searchParams.get("url") === "jobs.lever.co/*";
      if (url.searchParams.get("showNumPages") === "true") {
        return Response.json({ pages: isLever ? 1 : 0 });
      }
      const lines = names.map((n) => JSON.stringify({ url: `https://jobs.lever.co/${n}` }));
      return new Response(isLever ? lines.join("\n") : "");
    }
    if (url.hostname === "api.lever.co") {
      const company = url.pathname.split("/").pop() ?? "";
      const listed = opts.companies[company];
      if (typeof listed === "number") return new Response("no", { status: listed });
      return Response.json(
        (listed ?? []).map((p, i) => ({
          id: uuid(i + 1),
          text: p.text,
          createdAt: NOW.getTime(),
          categories: p.location ? { location: p.location } : {},
          ...(p.workplaceType ? { workplaceType: p.workplaceType } : {}),
        })),
      );
    }
    return new Response("not found", { status: 404 });
  }) as typeof fetch;
  return { asked, fetchImpl };
}

function setup(
  w: ReturnType<typeof world>,
  opts: { known?: string[]; off?: string[]; cap?: number; titles?: string[] } = {},
) {
  const added: string[] = [];
  const slept: number[] = [];
  const reports: { dependency: string; outcome: CallOutcome }[] = [];
  let clock = NOW.getTime();
  const deps: SeedDeps = {
    resolve: async () => ["93.184.216.34"],
    fetch: w.fetchImpl,
    guard: {
      isOn: async (s) => !(opts.off ?? []).includes(s),
      acquire: async (): Promise<CallDecision> => ({ allowed: true, probe: false }),
      report: async (dependency, outcome) => {
        reports.push({ dependency, outcome });
      },
    },
    now: () => new Date(clock),
    sleep: async (ms) => {
      slept.push(ms);
      clock += ms;
    },
    known: async () => new Set(opts.known ?? []),
    preferences: async () => ({ ...PREFS, titles: opts.titles ?? PREFS.titles }),
    add: async (b: BoardTarget) => {
      if (added.length >= (opts.cap ?? 100)) return "capped";
      added.push(`${b.ats}:${b.board}`);
      return "added";
    },
  };
  return { deps, added, slept, reports };
}

const backend: Posting = { text: "Senior Backend Engineer", workplaceType: "remote" };
const sales: Posting = { text: "Account Executive", workplaceType: "remote" };

describe("matchesPaul (NS-330)", () => {
  const x = (
    title: string | null,
    remote: "remote" | "onsite" | null,
    location: string | null,
  ) => ({
    fields: {
      title,
      company: "Initech",
      location,
      remote,
      salaryMin: null,
      salaryMax: null,
      salaryCurrency: null,
      salaryPeriod: null,
      seniority: null,
      requirements: [],
      niceToHaves: [],
      applyUrl: null,
      ats: null,
      description: null,
      postedAt: null,
    },
    method: "ats_api" as const,
    ats: "lever" as const,
    atsPostingId: null,
  });

  it("keeps a job sharing a word with one of Paul's titles in a place he takes", () => {
    expect(matchesPaul(x("Backend Developer", "remote", null), PREFS)).toBe(true);
  });

  it("drops a job in a place Paul doesn't take", () => {
    expect(matchesPaul(x("Backend Engineer", "onsite", "Springfield"), PREFS)).toBe(false);
  });

  it("drops a job without meaningful overlap with Paul's target titles", () => {
    expect([
      matchesPaul(x("Account Executive", "remote", null), PREFS),
      matchesPaul(x("Senior Electrical Engineer", "remote", null), PREFS),
      matchesPaul(x(null, "remote", null), PREFS),
    ]).toEqual([false, false, false]);
  });
});

describe("seedBoards (NS-330)", () => {
  it("adds only the boards with a job matching Paul, and saves none of the jobs it read", async () => {
    const w = world({ companies: { initech: [sales, backend], globex: [sales] } });
    const s = setup(w);
    const r = await seedBoards(s.deps);
    expect(s.added).toEqual(["lever:initech"]);
    expect(r.status === "done" && [r.summary.found, r.summary.checked, r.summary.kept]).toEqual([
      2, 2, 1,
    ]);
  });

  it("never checks a board discovery logged or Paul watches", async () => {
    const w = world({ companies: { initech: [backend], globex: [backend] } });
    const s = setup(w, { known: ["lever:initech"] });
    const r = await seedBoards(s.deps);
    expect([s.added, w.asked.some((u) => u.includes("/initech"))]).toEqual([
      ["lever:globex"],
      false,
    ]);
    expect(r.status === "done" && r.summary.known).toBe(1);
  });

  it("stops checking once the day's cap is reached", async () => {
    const w = world({ companies: { a1: [backend], a2: [backend], a3: [backend] } });
    const s = setup(w, { cap: 1 });
    const r = await seedBoards(s.deps);
    expect(s.added).toEqual(["lever:a1"]);
    // a2 was kept but refused by the cap: it and a3 wait for another day.
    expect(r.status === "done" && [r.summary.capped, r.summary.checked, r.summary.left]).toEqual([
      true,
      2,
      2,
    ]);
  });

  it("adds nothing on a second run once the first reached the day's cap", async () => {
    const w = world({ companies: { a1: [backend], a2: [backend], a3: [backend] } });
    const first = setup(w, { cap: 1 });
    await seedBoards(first.deps);
    // The same day: the database's count is shared, and a1 is now known.
    const second = setup(w, { known: first.added });
    const r = await seedBoards({ ...second.deps, add: first.deps.add });
    expect([first.added, r.status === "done" && [r.summary.added, r.summary.capped]]).toEqual([
      ["lever:a1"],
      [0, true],
    ]);
  });

  it("checks at most SEED_CHECKS_PER_RUN boards a run", async () => {
    const companies = Object.fromEntries(
      Array.from({ length: SEED_CHECKS_PER_RUN + 5 }, (_, i) => [`co${String(i)}`, [sales]]),
    );
    const s = setup(world({ companies }));
    const r = await seedBoards(s.deps);
    expect(r.status === "done" && [r.summary.checked, r.summary.left]).toEqual([
      SEED_CHECKS_PER_RUN,
      5,
    ]);
  });

  it("waits between two checks on the same ATS", async () => {
    const s = setup(world({ companies: { a1: [sales], a2: [sales] } }));
    await seedBoards(s.deps);
    expect(s.slept).toEqual([SAME_ATS_GAP_MS]);
  });

  it("counts a board whose API fails, tells its breaker, and doesn't add it", async () => {
    const w = world({ companies: { initech: 503, globex: [backend] } });
    const s = setup(w);
    const r = await seedBoards(s.deps);
    expect([s.added, r.status === "done" && r.summary.failed]).toEqual([["lever:globex"], 1]);
    expect(
      s.reports.filter((x) => x.dependency === "source:lever:found").map((x) => x.outcome.ok),
    ).toEqual([false, true]);
  });

  it("never counts boards that are gone against the breaker Paul's polling shares", async () => {
    const companies = Object.fromEntries(
      Array.from({ length: 6 }, (_, i) => [`gone${String(i)}`, 404] as const),
    );
    const s = setup(world({ companies }));
    const r = await seedBoards(s.deps);
    expect([
      r.status === "done" && r.summary.failed,
      s.reports.filter((x) => x.dependency === "source:lever:found").map((x) => x.outcome.ok),
    ]).toEqual([6, [true, true, true, true, true, true]]);
  });

  it("checks no board of an ATS whose switch is off", async () => {
    const w = world({ companies: { initech: [backend] } });
    const s = setup(w, { off: ["source:lever"] });
    const r = await seedBoards(s.deps);
    expect([s.added, w.asked.some((u) => u.includes("api.lever.co"))]).toEqual([[], false]);
    expect(r.status === "done" && [r.summary.checked, r.summary.skipped]).toEqual([0, 1]);
  });

  it("does nothing while discovery is paused", async () => {
    const w = world({ companies: { initech: [backend] } });
    const s = setup(w, { off: [DISCOVERY_SOURCE] });
    expect([await seedBoards(s.deps), w.asked]).toEqual([{ status: "paused" }, []]);
  });

  it("stops before the next board when discovery is paused partway through a run", async () => {
    const w = world({ companies: { initech: [backend], globex: [backend] } });
    const s = setup(w);
    // On at the start and before the first board, then paused (NS-382).
    let asks = 0;
    s.deps.guard = {
      ...s.deps.guard,
      isOn: async (name) => (name === DISCOVERY_SOURCE ? ++asks <= 2 : true),
    };
    const r = await seedBoards(s.deps);
    expect([
      s.added.length,
      r.status === "done" && [r.summary.checked, r.summary.pausedMidRun, r.summary.left],
    ]).toEqual([1, [1, true, 1]]);
  });

  it("stops before the next board when the caller's own setting turns off", async () => {
    const w = world({ companies: { initech: [backend], globex: [backend] } });
    const s = setup(w);
    let asks = 0;
    s.deps.stillOn = async () => ++asks <= 1;
    const r = await seedBoards(s.deps);
    expect([
      s.added.length,
      r.status === "done" && [r.summary.checked, r.summary.pausedMidRun, r.summary.left],
    ]).toEqual([1, [1, true, 1]]);
  });

  it("does nothing while Common Crawl's index is switched off", async () => {
    const w = world({ companies: { initech: [backend] } });
    const s = setup(w, { off: [CRAWL_SOURCE] });
    expect([await seedBoards(s.deps), w.asked]).toEqual([{ status: "paused" }, []]);
  });

  it("asks Paul for his titles before reading anything", async () => {
    const w = world({ companies: { initech: [backend] } });
    const s = setup(w, { titles: [] });
    expect([await seedBoards(s.deps), w.asked]).toEqual([{ status: "no_titles" }, []]);
  });

  it("says the index is unavailable when its crawl list can't be read", async () => {
    const s = setup(world({ companies: {}, indexStatus: 503 }));
    expect(await seedBoards(s.deps)).toEqual({ status: "index_unavailable" });
  });

  it("adds nothing on a second run the same day once the first added it", async () => {
    const w = world({ companies: { initech: [backend] } });
    const s = setup(w);
    await seedBoards(s.deps);
    // The second run sees the board as known, as readKnownBoards would.
    const again = setup(w, { known: s.added });
    await seedBoards(again.deps);
    expect([s.added, again.added]).toEqual([["lever:initech"], []]);
  });
});

it("checks indexed alert employers first without overriding title filters", async () => {
  const { deps, added } = setup(
    world({ companies: { other: [backend], globex: [backend], initech: [sales] } }),
  );
  deps.alertCompanies = async () => ["Globex Inc.", "Initech"];
  await seedBoards(deps);
  expect(added).toEqual(["lever:globex", "lever:other"]);
});

it("advances across a recurring index and includes sources beyond the first day's cap", () => {
  const boards: BoardTarget[] = Array.from({ length: SEED_CHECKS_PER_RUN * 2 }, (_, i) => ({
    board: String(i),
    ats: "lever",
    url: "https://example.com",
  }));
  boards.push({ ats: "greenhouse", board: "other", url: "https://example.com" });
  const today = dailyBoards(boards, NOW);
  const tomorrow = dailyBoards(boards, new Date(NOW.getTime() + 86_400_000));
  expect(today[1]?.board).toBe("other");
  expect(new Set(today).size).toBe(boards.length);
  expect(tomorrow[0]).not.toBe(today[0]);
  expect(dailyBoards(boards, NOW)).toEqual(today);
});
