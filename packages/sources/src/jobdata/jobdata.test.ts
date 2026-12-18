import type { CallDecision, CallOutcome } from "@northstar/domain";
import { describe, expect, it } from "vitest";
import { type JobDataPorts, requestJobData } from "./client.js";
import { type JobDataSettingError, loadJobDataConfig } from "./config.js";
import { EndpointNotAllowed, jobDataUrl } from "./endpoints.js";
import { parseJobs } from "./postings.js";
import {
  atsJob,
  expiredIds,
  jobBoardJob,
  noTitleJob,
  plainHttpJob,
  prohibitedJob,
  remoteJob,
} from "./test/answers.js";

// The job-data provider's client (NS-514), offline: a fake fetch answers with synthetic bodies
// shaped like the provider's documented schema. No test reaches the network.

type Sent = { url: string; init: RequestInit };

function harness(
  answer: () => Promise<Response> | Response,
  over: Partial<{
    on: boolean;
    apiKey: string | null;
    switchOn: boolean;
    used: { today: number; month: number };
    decision: CallDecision;
  }> = {},
) {
  const sent: Sent[] = [];
  const recorded: string[] = [];
  const reports: CallOutcome[] = [];
  const calls: string[] = [];
  const recordedAtSend: number[] = [];
  const ports: JobDataPorts = {
    config: {
      on: over.on ?? true,
      apiKey: over.apiKey === undefined ? "test-key" : over.apiKey,
      dailyRequests: 4,
      monthlyRequests: 90,
    },
    guard: {
      isOn: async (subsystem) => {
        calls.push(`isOn:${subsystem}`);
        return over.switchOn ?? true;
      },
      acquire: async (dependency) => {
        calls.push(`acquire:${dependency}`);
        return over.decision ?? { allowed: true, probe: false };
      },
      report: async (_dependency, outcome) => {
        reports.push(outcome);
      },
    },
    requests: {
      count: async () => {
        calls.push("count");
        return over.used ?? { today: 0, month: 0 };
      },
      record: async (endpoint) => {
        recorded.push(endpoint);
      },
    },
    fetch: async (url, init) => {
      sent.push({ url: String(url), init: init ?? {} });
      recordedAtSend.push(recorded.length);
      return answer();
    },
  };
  return { ports, sent, recorded, reports, calls, recordedAtSend };
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

describe("the endpoint allowlist (NS-514)", () => {
  it("refuses the job-board feed before any port runs", async () => {
    const h = harness(() => json([]));
    await expect(requestJobData(h.ports, "active-jb", { time_frame: "1h" })).rejects.toEqual(
      new EndpointNotAllowed("endpoint"),
    );
    expect([h.calls, h.sent, h.recorded]).toEqual([[], [], []]);
  });

  it("refuses any other path, a query key it doesn't know and an html description", () => {
    const codes = [
      () => jobDataUrl("expired-jb"),
      () => jobDataUrl("../active-jb"),
      () => jobDataUrl("active-ats", { source: "linkedin" }),
      () => jobDataUrl("active-ats", { description_format: "html" }),
      () => jobDataUrl("active-ats", { limit: "5000" }),
    ].map((make) => {
      try {
        make();
        return "built";
      } catch (error) {
        return (error as EndpointNotAllowed).code;
      }
    });
    expect(codes).toEqual(["endpoint", "endpoint", "query_key", "query_value", "query_value"]);
  });

  it("builds the career-site feed's URL on the fixed host", () => {
    expect(
      jobDataUrl("active-ats", { time_frame: "1h", limit: "100", description_format: "text" }).href,
    ).toBe(
      "https://data.fantastic.jobs/v1/active-ats?time_frame=1h&limit=100&description_format=text",
    );
  });
});

describe("what holds a request back (NS-514)", () => {
  it("sends nothing while off, with no key, paused, at a cap or with the breaker open", async () => {
    const retryAt = new Date("2026-12-18T12:00:00Z");
    const cases = [
      harness(() => json([]), { on: false }),
      harness(() => json([]), { apiKey: null }),
      harness(() => json([]), { switchOn: false }),
      harness(() => json([]), { used: { today: 4, month: 10 } }),
      harness(() => json([]), { used: { today: 1, month: 90 } }),
      harness(() => json([]), { decision: { allowed: false, retryAt, lastError: null } }),
    ];
    const results = [];
    for (const h of cases) results.push(await requestJobData(h.ports, "active-ats"));
    expect([results, cases.flatMap((h) => [...h.sent, ...h.recorded])]).toEqual([
      [
        { kind: "off" },
        { kind: "no_key" },
        { kind: "paused" },
        { kind: "capped", window: "day" },
        { kind: "capped", window: "month" },
        { kind: "held_back", retryAt },
      ],
      [],
    ]);
  });
  it("asks the switch, then the caps, and takes the breaker's probe only once under both caps", async () => {
    const retryAt = new Date("2026-12-18T12:00:00Z");
    const cases = [
      harness(() => json([]), { switchOn: false }),
      harness(() => json([]), { used: { today: 4, month: 10 } }),
      harness(() => json([]), { decision: { allowed: false, retryAt, lastError: null } }),
    ];
    for (const h of cases) await requestJobData(h.ports, "active-ats");
    expect(cases.map((h) => h.calls)).toEqual([
      ["isOn:source:jobdata"],
      ["isOn:source:jobdata", "count"],
      ["isOn:source:jobdata", "count", "acquire:source:jobdata"],
    ]);
  });
});

describe("one request (NS-514)", () => {
  it("counts it first and sends the key only in its header, refusing redirects", async () => {
    const h = harness(() => json([atsJob]));
    await requestJobData(h.ports, "active-ats", { time_frame: "1h" });
    const [request] = h.sent;
    expect([
      h.recordedAtSend,
      request?.url,
      request?.init.redirect,
      (request?.init.headers as Record<string, string> | undefined)?.authorization,
      request?.url.includes("test-key"),
    ]).toEqual([
      [1],
      "https://data.fantastic.jobs/v1/active-ats?time_frame=1h",
      "error",
      "Bearer test-key",
      false,
    ]);
  });

  it("counts no answer, 429 and 5xx against the breaker, and a 401 as the provider answering", async () => {
    const answers: Array<() => Promise<Response> | Response> = [
      () => Promise.reject(new TypeError("fetch failed")),
      () => json({}, 429),
      () => json({}, 504),
      () => json({}, 401),
    ];
    const outcomes = [];
    for (const answer of answers) {
      const h = harness(answer);
      outcomes.push([(await requestJobData(h.ports, "active-ats")).kind, h.reports[0]?.ok]);
    }
    expect(outcomes).toEqual([
      ["failed", false],
      ["failed", false],
      ["failed", false],
      ["refused", true],
    ]);
  });

  it("refuses an answer that isn't a JSON array, without counting it against the breaker", async () => {
    const h = harness(() => json({ jobs: [atsJob] }));
    expect([await requestJobData(h.ports, "active-ats"), h.reports]).toEqual([
      { kind: "failed", code: "invalid_answer" },
      [{ ok: true }],
    ]);
  });

  it("counts a body cut off after a 200 against the breaker as no answer", async () => {
    const cutOff = new ReadableStream({
      start(controller) {
        controller.enqueue(new TextEncoder().encode("[{"));
        controller.error(new TypeError("terminated"));
      },
    });
    const h = harness(() => new Response(cutOff, { status: 200 }));
    expect([await requestJobData(h.ports, "active-ats"), h.reports]).toEqual([
      { kind: "failed", code: "no_answer" },
      [{ ok: false, error: "JobDataUnavailable" }],
    ]);
  });

  it("reads expired jobs as the provider's ids", async () => {
    const h = harness(() => json(expiredIds));
    expect(await requestJobData(h.ports, "expired-ats", { time_frame: "1h" })).toEqual({
      kind: "expired",
      providerIds: ["1900000010", "1900000011"],
    });
  });
});

describe("parsing postings (NS-514)", () => {
  it("keeps only the normalized fields, never an ai_, org_ or hiring manager field", () => {
    expect(parseJobs([atsJob, remoteJob])).toEqual({
      postings: [
        {
          providerId: "1900000001",
          title: "Backend Engineer",
          company: "Globex",
          url: "https://boards.greenhouse.io/globex/jobs/1234567",
          postedAt: new Date("2026-12-17T08:00:00Z"),
          createdAt: new Date("2026-12-17T09:00:00Z"),
          validThrough: null,
          places: ["Austin, Texas, United States"],
          remote: false,
          description: "Build the payments API.",
        },
        {
          providerId: "1900000002",
          title: "Platform Engineer",
          company: "Initech",
          url: "https://jobs.ashbyhq.com/initech/0b0c0d0e-1111-2222-3333-444455556666",
          postedAt: null,
          createdAt: new Date("2026-12-17T09:00:00Z"),
          validThrough: null,
          places: [],
          remote: true,
          description: null,
        },
      ],
      dropped: 0,
    });
  });

  it("drops a job-board posting, a plain-http link, a prohibited site and a job with no title", () => {
    expect(parseJobs([jobBoardJob, plainHttpJob, prohibitedJob, noTitleJob, atsJob])).toEqual({
      postings: [expect.objectContaining({ providerId: "1900000001" })],
      dropped: 4,
    });
  });
});

describe("settings (NS-514)", () => {
  it("is off with no key by default, and a placeholder key is no key", () => {
    expect([
      loadJobDataConfig({}),
      loadJobDataConfig({ JOB_DATA: "on", JOB_DATA_API_KEY: "change-me" }).apiKey,
    ]).toEqual([{ on: false, apiKey: null, dailyRequests: 4, monthlyRequests: 90 }, null]);
  });

  it("refuses a switch or cap that isn't a valid value, by its name", () => {
    const names = [
      { JOB_DATA: "yes" },
      { JOB_DATA_DAILY_REQUESTS: "0" },
      { JOB_DATA_MONTHLY_REQUESTS: "ten" },
    ].map((env) => {
      try {
        loadJobDataConfig(env);
        return "loaded";
      } catch (error) {
        return (error as JobDataSettingError).setting;
      }
    });
    expect(names).toEqual(["JOB_DATA", "JOB_DATA_DAILY_REQUESTS", "JOB_DATA_MONTHLY_REQUESTS"]);
  });
});
