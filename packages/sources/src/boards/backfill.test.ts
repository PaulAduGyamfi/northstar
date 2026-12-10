import type { DescriptionGap, DescriptionReadOutcome } from "@northstar/db";
import type { CallDecision, CallOutcome } from "@northstar/domain";
import { describe, expect, it } from "vitest";
import { fakeWeb, type Page } from "../test/fake-web.js";
import {
  BACKFILL_PER_PASS,
  backfillDescriptions,
  detailOf,
  MAX_READ_FAILURES,
} from "./backfill.js";

// Descriptions read again (#794 item 30's backfill) on a fake web and an in-memory store.
// Synthetic postings on invented tenants.

const NOW = new Date("2026-12-10T12:00:00Z");
const WD_LINK = "https://initech.wd5.myworkdayjobs.com/Careers/job/Remote/Engineer_R-1001";
const WD_JSON =
  "https://initech.wd5.myworkdayjobs.com/wday/cxs/initech/Careers/job/Remote/Engineer_R-1001";
const SR_LINK = "https://jobs.smartrecruiters.com/Acme/744000012345678";
const SR_JSON = "https://api.smartrecruiters.com/v1/companies/Acme/postings/744000012345678";
const WD_PAGE: Page = {
  body: { jobPostingInfo: { title: "Engineer", jobDescription: "<p>Build the platform.</p>" } },
};

const wd = (n = 1): DescriptionGap => ({ jobId: `job-${n}`, ats: "workday", url: WD_LINK });
const sr = (n = 2): DescriptionGap => ({ jobId: `job-${n}`, ats: "smartrecruiters", url: SR_LINK });

function world(pages: Record<string, Page>, gaps: DescriptionGap[]) {
  const web = fakeWeb(pages);
  const recorded: [string, DescriptionReadOutcome][] = [];
  const reports: [string, CallOutcome][] = [];
  const off = new Set<string>();
  const held = new Set<string>();
  const ports = {
    ...web.deps,
    guard: {
      isOn: async (name: string) => !off.has(name),
      acquire: async (name: string): Promise<CallDecision> =>
        held.has(name)
          ? { allowed: false, retryAt: NOW, lastError: null }
          : { allowed: true, probe: false },
      report: async (name: string, outcome: CallOutcome) => {
        reports.push([name, outcome]);
      },
    },
    read: async (limit: number) => gaps.slice(0, limit),
    record: async (gap: DescriptionGap, outcome: DescriptionReadOutcome) => {
      recorded.push([gap.jobId, outcome]);
      return { kind: outcome.kind === "found" ? ("filled" as const) : ("tried" as const) };
    },
    now: () => NOW,
    failures: new Map<string, { count: number; day: string }>(),
  };
  return { ports, recorded, reports, off, held, asked: web.asked };
}

describe("detailOf", () => {
  it("rebuilds a Workday job's and a SmartRecruiters posting's detail reference from the stored link", () => {
    expect([detailOf(WD_LINK), detailOf(SR_LINK)]).toEqual([
      {
        kind: "workday",
        host: "initech.wd5.myworkdayjobs.com",
        tenant: "initech",
        site: "Careers",
        path: "job/Remote/Engineer_R-1001",
      },
      { kind: "smartrecruiters", company: "Acme", id: "744000012345678" },
    ]);
  });

  it("reads no other link", () => {
    expect([
      detailOf("https://boards.greenhouse.io/acme/jobs/1"),
      detailOf("https://initech.wd5.myworkdayjobs.com/Careers"),
      detailOf("not a link"),
    ]).toEqual([null, null, null]);
  });
});

describe("backfillDescriptions", () => {
  it("reads a Workday job's description, records it and tells the breaker the ATS worked", async () => {
    const w = world({ [WD_JSON]: WD_PAGE }, [wd()]);
    const step = await backfillDescriptions(w.ports);
    expect([step, w.recorded, w.reports, w.asked]).toEqual([
      { kind: "ran", tried: 1, filled: 1, paused: 0, stoppedBy: null },
      [["job-1", { kind: "found", description: "Build the platform." }]],
      [["source:workday:details", { ok: true }]],
      [WD_JSON],
    ]);
  });

  it("reads at most BACKFILL_PER_PASS jobs a pass", async () => {
    const gaps = [wd(1), wd(2), wd(3)];
    const w = world({ [WD_JSON]: WD_PAGE }, gaps);
    await backfillDescriptions(w.ports);
    expect(w.recorded.length).toBe(BACKFILL_PER_PASS);
  });

  it("records a posting that is gone as final, and counts it as the ATS answering", async () => {
    const w = world({ [SR_JSON]: { status: 404, body: "gone" } }, [sr()]);
    const step = await backfillDescriptions(w.ports);
    expect([step.tried, w.recorded, w.reports]).toEqual([
      1,
      [["job-2", { kind: "unavailable" }]],
      [["source:smartrecruiters:details", { ok: true }]],
    ]);
  });

  it("records nothing for a posting answering 503, counts it against the breaker and stops the pass", async () => {
    const w = world({ [SR_JSON]: { status: 503, body: "busy" } }, [sr(2), wd(3)]);
    const step = await backfillDescriptions(w.ports);
    expect([step, w.recorded, w.reports]).toEqual([
      { kind: "ran", tried: 0, filled: 0, paused: 0, stoppedBy: "DetailUnavailable" },
      [],
      [["source:smartrecruiters:details", { ok: false, error: "DetailUnavailable" }]],
    ]);
  });

  it("records a job as final once its read has failed on MAX_READ_FAILURES days", async () => {
    const w = world({ [SR_JSON]: { status: 503, body: "busy" } }, [sr(2)]);
    const day = (n: number) => () => new Date(NOW.getTime() + n * 86_400_000);
    for (let i = 0; i < MAX_READ_FAILURES - 1; i++) {
      w.ports.now = day(i);
      await backfillDescriptions(w.ports);
      // A second pass the same day reads nothing: the job waits for tomorrow.
      await backfillDescriptions(w.ports);
    }
    const before = [...w.recorded];
    w.ports.now = day(MAX_READ_FAILURES - 1);
    await backfillDescriptions(w.ports);
    expect([before, w.recorded, w.ports.failures.size]).toEqual([
      [],
      [["job-2", { kind: "unavailable" }]],
      0,
    ]);
  });

  it("reads the jobs behind one that failed today, and asks that one nothing more today", async () => {
    const w = world({ [SR_JSON]: { status: 503, body: "busy" }, [WD_JSON]: WD_PAGE }, [
      sr(2),
      wd(3),
    ]);
    await backfillDescriptions(w.ports);
    await backfillDescriptions(w.ports);
    expect([w.recorded, w.asked]).toEqual([
      [["job-3", { kind: "found", description: "Build the platform." }]],
      [SR_JSON, WD_JSON],
    ]);
  });

  it("counts a Workday posting answering 503 against the breaker, never as final", async () => {
    const w = world({ [WD_JSON]: { status: 503, body: "busy" } }, [wd(1)]);
    const step = await backfillDescriptions(w.ports);
    expect([step.stoppedBy, w.recorded, w.reports]).toEqual([
      "DetailUnavailable",
      [],
      [["source:workday:details", { ok: false, error: "DetailUnavailable" }]],
    ]);
  });

  it("looks past jobs on a paused ATS, so the other ATS's jobs are still read", async () => {
    const w = world(
      {
        [SR_JSON]: {
          body: { jobAd: { sections: { jobDescription: { text: "<p>Run it.</p>" } } } },
        },
      },
      [wd(1), wd(3), sr(2)],
    );
    w.off.add("source:workday");
    const step = await backfillDescriptions(w.ports);
    expect([step.paused, w.recorded]).toEqual([
      2,
      [["job-2", { kind: "found", description: "Run it." }]],
    ]);
  });

  it("reads nothing for an ATS switched off or held by its breaker, and leaves it for later", async () => {
    const w = world({ [WD_JSON]: WD_PAGE }, [wd(1), sr(2)]);
    w.off.add("source:workday");
    w.held.add("source:smartrecruiters:details");
    const step = await backfillDescriptions(w.ports);
    expect([step, w.recorded, w.asked]).toEqual([
      { kind: "ran", tried: 0, filled: 0, paused: 2, stoppedBy: null },
      [],
      [],
    ]);
  });

  it("never asks Paul's own boards' breaker, only the backfill's own", async () => {
    const w = world({ [WD_JSON]: WD_PAGE }, [wd()]);
    const asked: string[] = [];
    const acquire = w.ports.guard.acquire;
    w.ports.guard.acquire = async (name) => {
      asked.push(name);
      return acquire(name);
    };
    await backfillDescriptions(w.ports);
    expect(asked).toEqual(["source:workday:details"]);
  });

  it("records a link whose API isn't its source's ATS as final, asking nothing", async () => {
    const mixed: DescriptionGap = { jobId: "job-8", ats: "smartrecruiters", url: WD_LINK };
    const w = world({ [WD_JSON]: WD_PAGE }, [mixed]);
    await backfillDescriptions(w.ports);
    expect([w.recorded, w.asked]).toEqual([[["job-8", { kind: "unavailable" }]], []]);
  });

  it("records a stored link no posting API reads as final, asking nothing", async () => {
    const odd: DescriptionGap = { jobId: "job-9", ats: "workday", url: "https://example.com/x" };
    const w = world({}, [odd]);
    await backfillDescriptions(w.ports);
    expect([w.recorded, w.asked]).toEqual([[["job-9", { kind: "unavailable" }]], []]);
  });
});
