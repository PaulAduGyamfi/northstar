import { createServer, type Server } from "node:http";
import type { ApplicationProgressFacts, ApplicationRow } from "@northstar/db";
import { pipelineMetrics, type Results, results } from "@northstar/domain";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { ApiConfig } from "./config.js";
import { type PipelinePorts, pipelineEndpoints } from "./pipeline.js";
import { createApi } from "./server.js";
import { createSessions } from "./sessions.js";
import { portOf, type Sent, send } from "./test/http.js";

// The pipeline endpoints (NS-168) over a real http server, with the database faked. Synthetic
// jobs only.
const HASH = "62af8704764faf8ea82fc61ce9c4c3908b6cb97d463a634e9e587d7c885db0ef"; // sha256("test-key")
// The real SHA-256 of "test-extension-token", so the token sent below is valid (as in
// capture.test.ts): a 401 proves these session endpoints ignore it.
const EXT_HASH = "2f50a0607c1fb6606c98272169b134502f7c188b1e17f3d1579320aa3e3fb6c4";
const WEB = "http://northstar.localhost:3100";
const T = new Date("2026-11-25T12:00:00Z");
const A1 = "0b6f3f8e-6a55-4c7e-9a52-5d6b2f8a1c01";
const J1 = "5c1e2d3f-4a5b-4c6d-8e7f-9a0b1c2d3e4f";

const ROW: ApplicationRow = {
  applicationId: A1,
  jobId: J1,
  status: "submitted",
  jobTitle: "Backend Engineer",
  company: "Example Corp",
  ats: "greenhouse",
  fitScore: 88,
  fitBand: "queue",
  createdAt: T,
  updatedAt: T,
};

let server: Server;
let cookie: string;
let ports: PipelinePorts;
let calls: unknown[];
let again: boolean | "throw";
let requeueAnswer: "queued" | "not_found" | "not_turned_down" | "throw";
// Paul's queue actions (NS-405 slice 2).
let removeAnswer: "removed" | "not_found" | "not_in_queue" | "throw";
// "Your results" (NS-414): what the results port answers, or a throw.
let resultsAnswer: Results | "throw";
let keepAnswer: "changed" | "unchanged" | "not_found" | "not_in_queue" | "throw";
// "Put it back" (NS-417): what the port answers, and which applications may be put back.
let putBackAnswer:
  | "put_back"
  | "not_found"
  | "not_removed"
  | "posting_closed"
  | "linked_application"
  | "throw";
let putBackableIds: Set<string> | "throw";
let keptIds: Set<string> | "throw";
// Live progress (NS-318 slice 2b): the stored facts and the job pipeline's setting, or a failure.
let facts: Map<string, ApplicationProgressFacts> | "throw";
let preparing: boolean | "throw";
// Whether the pipeline pool beats now (NS-431), or a failure.
let running: boolean | "throw";
let row: ApplicationRow;
let progressCalls: string[][];
// The time-left estimate (NS-337 slice 2): step start times and usual minutes, or a failure.
let starts: Map<string, Date> | "throw";
let usual: { prepare: number; send: number } | "throw";
let wakeWorks: boolean;

beforeEach(async () => {
  calls = [];
  again = false;
  requeueAnswer = "queued";
  removeAnswer = "removed";
  keepAnswer = "changed";
  putBackAnswer = "put_back";
  putBackableIds = new Set();
  keptIds = new Set();
  resultsAnswer = results([], new Date("2026-11-11T12:00:00Z"));
  facts = new Map();
  preparing = true;
  running = true;
  progressCalls = [];
  starts = new Map();
  usual = { prepare: 6, send: 2 };
  wakeWorks = true;
  row = ROW;
  ports = {
    list: async (filter) => {
      calls.push(["list", filter]);
      return [row];
    },
    metrics: async () => {
      calls.push("metrics");
      return pipelineMetrics([]);
    },
    timeline: async (id) => {
      calls.push(["timeline", id]);
      if (id !== A1) return null;
      return {
        application: ROW,
        items: [
          {
            occurredAt: T,
            type: "application.submitted",
            actor: "agent:apply",
            line: "Sent the application",
          },
        ],
      };
    },
  };
  const sessions = createSessions(() => 0);
  cookie = `ns_session=${sessions.open().token}`;
  server = createServer();
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  const config: ApiConfig = { signinKeySha256: HASH, port: portOf(server), webOrigin: WEB };
  server.on(
    "request",
    createApi({
      config,
      sessions,
      extensionTokenSha256: EXT_HASH,
      extra: pipelineEndpoints({
        wake: async (id) => {
          calls.push(["wake", id]);
          return wakeWorks;
        },
        list: (filter) => ports.list(filter),
        timeline: (id) => ports.timeline(id),
        metrics: () => ports.metrics(),
        results: async () => {
          calls.push("results");
          if (resultsAnswer === "throw") throw new Error("connection refused (secret detail)");
          return resultsAnswer;
        },
        canPrepareAgain: async () => {
          if (again === "throw") throw new Error("connection refused (secret detail)");
          return again;
        },
        remove: async (id) => {
          calls.push(["remove", id]);
          if (removeAnswer === "throw") throw new Error("connection refused (secret detail)");
          return removeAnswer;
        },
        keep: async (id, kept) => {
          calls.push(["keep", id, kept]);
          if (keepAnswer === "throw") throw new Error("connection refused (secret detail)");
          return keepAnswer;
        },
        putBack: async (id) => {
          calls.push(["putBack", id]);
          if (putBackAnswer === "throw") throw new Error("connection refused (secret detail)");
          return putBackAnswer;
        },
        putBackable: async () => {
          if (putBackableIds === "throw") throw new Error("connection refused (secret detail)");
          return putBackableIds;
        },
        kept: async () => {
          if (keptIds === "throw") throw new Error("connection refused (secret detail)");
          return keptIds;
        },
        requeue: async (id) => {
          calls.push(["requeue", id]);
          if (requeueAnswer === "throw") throw new Error("connection refused (secret detail)");
          return requeueAnswer;
        },
        stops: async (ids) => ports.stops?.(ids) ?? new Map(),
        blockers: async (ids) => ports.blockers?.(ids) ?? new Map(),
        failures: async (ids) => ports.failures?.(ids) ?? new Map(),
        pickups: async (eligible) => ports.pickups?.(eligible) ?? new Map(),
        progress: async (ids) => {
          progressCalls.push(ids);
          if (facts === "throw") throw new Error("connection refused (secret detail)");
          return facts;
        },
        preparing: async () => {
          if (preparing === "throw") throw new Error("connection refused (secret detail)");
          return preparing;
        },
        running: async () => {
          if (running === "throw") throw new Error("connection refused (secret detail)");
          return running;
        },
        stepStarts: async () => {
          if (starts === "throw") throw new Error("connection refused (secret detail)");
          return starts;
        },
        usualMinutes: async () => {
          if (usual === "throw") throw new Error("connection refused (secret detail)");
          return {
            prepare: { minutes: usual.prepare, measured: true },
            send: { minutes: usual.send, measured: true },
          };
        },
      }),
    }),
  );
});

afterEach(async () => {
  await new Promise<void>((done) => server.close(() => done()));
});

const get = (path: string, withCookie = true): Promise<Sent> =>
  send(server, { method: "GET", path, headers: withCookie ? { cookie } : {} });

const APP_JSON = {
  applicationId: A1,
  jobId: J1,
  status: "submitted",
  jobTitle: "Backend Engineer",
  company: "Example Corp",
  ats: "greenhouse",
  fitScore: 88,
  fitBand: "queue",
  createdAt: "2026-11-25T12:00:00.000Z",
  updatedAt: "2026-11-25T12:00:00.000Z",
  progress: { step: "sent", needs: null },
  kept: false,
};

describe("who may call them", () => {
  it("each endpoint refuses a request without a session with 401 and reads nothing", async () => {
    expect((await get("/applications", false)).status).toBe(401);
    expect((await get(`/applications/timeline?id=${A1}`, false)).status).toBe(401);
    expect(calls).toEqual([]);
  });

  it("a valid extension token can't read the pipeline", async () => {
    const bearer = { authorization: "Bearer test-extension-token" };
    const read = (path: string) => send(server, { method: "GET", path, headers: bearer });
    expect([
      (await read("/applications")).status,
      (await read(`/applications/timeline?id=${A1}`)).status,
    ]).toEqual([401, 401]);
    expect(calls).toEqual([]);
  });
});

describe("GET /applications", () => {
  it("lists applications with times as ISO text", async () => {
    const res = await get("/applications");
    expect([res.status, JSON.parse(res.body)]).toEqual([200, { items: [APP_JSON] }]);
  });

  it("passes each filter to the read, and only those fields", async () => {
    const res = await get(
      "/applications?company=Globex&band=queue&source=other&from=2026-11-01&to=2026-11-30&x=1",
    );
    expect([res.status, calls]).toEqual([
      200,
      [
        [
          "list",
          {
            company: "Globex",
            band: "queue",
            source: "other",
            from: "2026-11-01",
            to: "2026-11-30",
          },
        ],
      ],
    ]);
  });

  it("refuses a bad band, source, date or range with 400, before reading", async () => {
    const statuses = [];
    for (const q of [
      "band=great",
      "source=Green%20house",
      "from=2026-13-01",
      "to=2026-02-30",
      "from=2026-11-02&to=2026-11-01",
      `company=${"x".repeat(101)}`,
    ]) {
      statuses.push((await get(`/applications?${q}`)).status);
    }
    expect([statuses, calls]).toEqual([[400, 400, 400, 400, 400, 400], []]);
  });

  it("answers 503 when the pipeline can't be read", async () => {
    ports.list = async () => {
      throw new Error("database down");
    };
    const res = await get("/applications");
    expect([res.status, JSON.parse(res.body)]).toEqual([503, { error: "unavailable" }]);
  });
});

describe("GET /applications/timeline", () => {
  it("passes the posting link through for the application detail", async () => {
    const postingUrl = "https://jobs.example.com/backend-engineer";
    ports.timeline = async () => ({ application: ROW, items: [], postingUrl });
    const res = await get(`/applications/timeline?id=${A1}`);
    expect([res.status, JSON.parse(res.body).postingUrl]).toEqual([200, postingUrl]);
  });

  it("passes on where Paul applies himself for a Google careers job (NS-393)", async () => {
    const byHandUrl = "https://www.google.com/about/careers/applications/jobs/results/1-engineer/";
    ports.timeline = async () => ({ application: ROW, items: [], byHandUrl });
    const res = await get(`/applications/timeline?id=${A1}`);
    expect([res.status, JSON.parse(res.body).byHandUrl]).toEqual([200, byHandUrl]);
  });

  it("says a SmartRecruiters posting gets no extension fill, and says nothing otherwise (NS-488)", async () => {
    const byHandUrl = "https://jobs.smartrecruiters.com/Initech/1001";
    ports.timeline = async () => ({ application: ROW, items: [], byHandUrl, noFill: true });
    const marked = JSON.parse((await get(`/applications/timeline?id=${A1}`)).body);
    ports.timeline = async () => ({ application: ROW, items: [], byHandUrl, noFill: false });
    const plain = JSON.parse((await get(`/applications/timeline?id=${A1}`)).body);
    expect([marked.noFill, Object.hasOwn(plain, "noFill")]).toEqual([true, false]);
  });

  it("returns the application and its timeline", async () => {
    const res = await get(`/applications/timeline?id=${A1}`);
    expect([res.status, JSON.parse(res.body)]).toEqual([
      200,
      {
        application: APP_JSON,
        items: [
          {
            occurredAt: "2026-11-25T12:00:00.000Z",
            type: "application.submitted",
            actor: "agent:apply",
            line: "Sent the application",
          },
        ],
        canPrepareAgain: false,
        canPutBack: false,
      },
    ]);
  });

  it("says when Paul may put a removed application back (NS-417)", async () => {
    putBackableIds = new Set([A1]);
    const res = await get(`/applications/timeline?id=${A1}`);
    expect(JSON.parse(res.body).canPutBack).toBe(true);
  });

  it("still answers the timeline, without Put it back, when that can't be read", async () => {
    putBackableIds = "throw";
    const res = await get(`/applications/timeline?id=${A1}`);
    expect([res.status, JSON.parse(res.body).canPutBack]).toEqual([200, false]);
  });

  it("says when a turned-down application can be prepared again (NS-293)", async () => {
    again = true;
    const res = await get(`/applications/timeline?id=${A1}`);
    expect(JSON.parse(res.body).canPrepareAgain).toBe(true);
  });

  it("still answers the timeline, without the offer, when that can't be read", async () => {
    again = "throw";
    const res = await get(`/applications/timeline?id=${A1}`);
    expect([res.status, JSON.parse(res.body).canPrepareAgain]).toEqual([200, false]);
  });

  it("answers 404 for an application it can't find", async () => {
    const res = await get("/applications/timeline?id=00000000-0000-4000-8000-000000000000");
    expect([res.status, JSON.parse(res.body)]).toEqual([404, { error: "not_found" }]);
  });

  it("refuses an id that isn't a uuid with 400, before reading", async () => {
    expect((await get("/applications/timeline?id=1%20or%201%3D1")).status).toBe(400);
    expect(calls).toEqual([]);
  });

  it("answers 503 when the timeline can't be read", async () => {
    ports.timeline = async () => {
      throw new Error("database down");
    };
    expect((await get(`/applications/timeline?id=${A1}`)).status).toBe(503);
  });
});

describe("live progress on GET /applications (NS-318 slice 2b)", () => {
  const queued = (): ApplicationRow => ({ ...ROW, status: "queued" });
  const progressOf = async () => JSON.parse((await get("/applications")).body).items[0].progress;

  it("reads the facts for the listed applications only", async () => {
    await get("/applications");
    expect(progressCalls).toEqual([[A1]]);
  });

  it("says a queued application is having its resume tailored", async () => {
    row = queued();
    facts = new Map([[A1, { tailored: false, needs: null }]]);
    expect(await progressOf()).toEqual({ step: "tailoring", needs: null });
  });

  it("passes on only the reason codes the page has words for", async () => {
    row = queued();
    facts = new Map([[A1, { tailored: true, needs: { no_phone: 1, some_new_code: 2 } }]]);
    expect(await progressOf()).toEqual({ step: "needs_you", needs: { no_phone: 1 } });
  });

  it("says nothing is preparing a queued application while the pipeline is off", async () => {
    row = queued();
    facts = new Map([[A1, { tailored: false, needs: null }]]);
    preparing = false;
    expect(await progressOf()).toEqual({ step: "not_started", needs: null });
  });

  it("says a queued application waits for Northstar while the pipeline is on but not running", async () => {
    row = queued();
    facts = new Map([[A1, { tailored: false, needs: null }]]);
    running = false;
    expect(await progressOf()).toEqual({ step: "not_running", needs: null });
  });

  it("gives a queued application no step when the heartbeat can't be read", async () => {
    row = queued();
    facts = new Map([[A1, { tailored: false, needs: null }]]);
    running = "throw";
    expect(await progressOf()).toBe(null);
  });

  it("still says the pipeline is off when nothing runs either", async () => {
    row = queued();
    facts = new Map([[A1, { tailored: false, needs: null }]]);
    preparing = false;
    running = false;
    expect(await progressOf()).toEqual({ step: "not_started", needs: null });
  });

  it("still shows a stop for Paul while Northstar isn't running", async () => {
    row = queued();
    facts = new Map([[A1, { tailored: true, needs: { no_phone: 1 } }]]);
    running = false;
    expect(await progressOf()).toEqual({ step: "needs_you", needs: { no_phone: 1 } });
  });

  it("gives a queued application no step when the setting can't be read", async () => {
    row = queued();
    facts = new Map([[A1, { tailored: false, needs: null }]]);
    preparing = "throw";
    expect(await progressOf()).toBe(null);
  });

  it("still lists applications, with no progress, when the facts can't be read", async () => {
    facts = "throw";
    const res = await get("/applications");
    expect([
      res.status,
      JSON.parse(res.body).items[0].progress,
      res.body.includes("secret"),
    ]).toEqual([200, null, false]);
  });

  it("gives the timeline's application its progress too", async () => {
    const res = await get(`/applications/timeline?id=${A1}`);
    expect(JSON.parse(res.body).application.progress).toEqual({ step: "sent", needs: null });
  });
});

describe("GET /pipeline/metrics (NS-208)", () => {
  it("refuses without a session and computes nothing", async () => {
    expect([(await get("/pipeline/metrics", false)).status, calls]).toEqual([401, []]);
  });

  it("returns the funnel and breakdowns", async () => {
    const res = await get("/pipeline/metrics");
    const body = JSON.parse(res.body);
    expect([
      res.status,
      body.funnel.map((f: { stage: string }) => f.stage),
      body.responseBy,
    ]).toEqual([
      200,
      ["discovered", "applied", "responded", "interviewing", "offer"],
      { source: [], band: [], timeToApply: [] },
    ]);
  });

  it("answers 503 when the histories can't be read", async () => {
    ports.metrics = async () => {
      throw new Error("database down");
    };
    const res = await get("/pipeline/metrics");
    expect([res.status, JSON.parse(res.body)]).toEqual([503, { error: "unavailable" }]);
  });
});

describe("GET /pipeline/results (NS-414)", () => {
  it("refuses without a session and computes nothing", async () => {
    expect([(await get("/pipeline/results", false)).status, calls]).toEqual([401, []]);
  });

  it("returns this week's counts, the time saved and the rates", async () => {
    resultsAnswer = results(
      [
        {
          createdAt: new Date("2026-11-09T00:00:00Z"),
          source: "greenhouse",
          fitBand: "queue",
          postedAt: null,
          moves: [{ to: "submitted", at: new Date("2026-11-10T00:00:00Z") }],
          submittedVia: "auto",
          variant: "reworded",
        },
      ],
      new Date("2026-11-11T12:00:00Z"),
    );
    const res = await get("/pipeline/results");
    const body = JSON.parse(res.body);
    expect([
      res.status,
      body.week,
      body.saved.applications,
      body.bySource.map((g: { key: string }) => g.key),
      body.byVariant.map((g: { key: string }) => g.key),
    ]).toEqual([
      200,
      { since: "2026-11-09", sent: 1, byNorthstar: 1, auto: 1 },
      1,
      ["greenhouse"],
      ["reworded"],
    ]);
  });

  it("answers 503 without the reason when the histories can't be read", async () => {
    resultsAnswer = "throw";
    const res = await get("/pipeline/results");
    expect([res.status, res.body]).toEqual([503, JSON.stringify({ error: "unavailable" })]);
  });
});

const requeue = (input: unknown, withCookie = true): Promise<Sent> =>
  send(server, {
    method: "POST",
    path: "/applications/requeue",
    headers: {
      ...(withCookie ? { cookie } : {}),
      origin: WEB,
      "content-type": "application/json",
    },
    body: JSON.stringify(input),
  });

describe("POST /applications/requeue (NS-293)", () => {
  it("refuses no session with 401 and a bad id with 400, moving nothing", async () => {
    expect([
      (await requeue({ applicationId: A1 }, false)).status,
      (await requeue({ applicationId: "1 or 1=1" })).status,
      calls,
    ]).toEqual([401, 400, []]);
  });

  it("sends the application back to be prepared", async () => {
    const res = await requeue({ applicationId: A1 });
    expect([res.status, JSON.parse(res.body), calls]).toEqual([
      200,
      { result: "queued" },
      [["requeue", A1]],
    ]);
  });

  it("answers each refusal with its own code", async () => {
    requeueAnswer = "not_found";
    const missing = await requeue({ applicationId: A1 });
    requeueAnswer = "not_turned_down";
    const waiting = await requeue({ applicationId: A1 });
    expect([
      [missing.status, JSON.parse(missing.body)],
      [waiting.status, JSON.parse(waiting.body)],
    ]).toEqual([
      [404, { error: "not_found" }],
      [409, { error: "not_turned_down" }],
    ]);
  });

  it("answers 503 without the database's message when the move fails", async () => {
    requeueAnswer = "throw";
    const res = await requeue({ applicationId: A1 });
    expect([res.status, res.body.includes("secret")]).toEqual([503, false]);
  });
});

const postTo = (path: string, input: unknown, withCookie = true): Promise<Sent> =>
  send(server, {
    method: "POST",
    path,
    headers: {
      ...(withCookie ? { cookie } : {}),
      origin: WEB,
      "content-type": "application/json",
    },
    body: JSON.stringify(input),
  });

describe("POST /applications/prepare-now", () => {
  it("starts a queued application's preparation under the signed-in session", async () => {
    const response = await postTo("/applications/prepare-now", { applicationId: A1 });
    expect([response.status, JSON.parse(response.body), calls]).toEqual([
      200,
      { startedNow: true },
      [["wake", A1]],
    ]);
  });

  it("reports a worker that could not start without claiming an application was sent", async () => {
    wakeWorks = false;
    const response = await postTo("/applications/prepare-now", { applicationId: A1 });
    expect([response.status, JSON.parse(response.body)]).toEqual([200, { startedNow: false }]);
    expect((await postTo("/applications/prepare-now", { applicationId: A1 }, false)).status).toBe(
      401,
    );
    expect((await postTo("/applications/prepare-now", { applicationId: "bad" })).status).toBe(400);
  });

  it.each([
    [false, false, "not_started"],
    [true, false, "not_running"],
  ] as const)(
    "explains a failed retry with preparation %s and a live worker %s",
    async (on, live, reason) => {
      wakeWorks = false;
      preparing = on;
      running = live;
      const response = await postTo("/applications/prepare-now", { applicationId: A1 });
      expect(JSON.parse(response.body)).toEqual({ startedNow: false, reason });
    },
  );

  it("does not guess that preparation is off or show errors when its state is unknown", async () => {
    wakeWorks = false;
    preparing = "throw";
    running = "throw";
    const response = await postTo("/applications/prepare-now", { applicationId: A1 });
    expect(JSON.parse(response.body)).toEqual({ startedNow: false });
  });
});

describe("POST /applications/remove (NS-405 slice 2)", () => {
  it("refuses no session with 401 and a bad id with 400, removing nothing", async () => {
    expect([
      (await postTo("/applications/remove", { applicationId: A1 }, false)).status,
      (await postTo("/applications/remove", { applicationId: "1 or 1=1" })).status,
      calls,
    ]).toEqual([401, 400, []]);
  });

  it("removes the application from the queue", async () => {
    const res = await postTo("/applications/remove", { applicationId: A1 });
    expect([res.status, JSON.parse(res.body), calls]).toEqual([
      200,
      { result: "removed" },
      [["remove", A1]],
    ]);
  });

  it("answers an application that isn't Paul's with 404", async () => {
    removeAnswer = "not_found";
    const res = await postTo("/applications/remove", { applicationId: A1 });
    expect([res.status, JSON.parse(res.body)]).toEqual([404, { error: "not_found" }]);
  });

  it("answers an application that already went out with 409", async () => {
    removeAnswer = "not_in_queue";
    const res = await postTo("/applications/remove", { applicationId: A1 });
    expect([res.status, JSON.parse(res.body)]).toEqual([409, { error: "not_in_queue" }]);
  });

  it("answers 503 without the database's message when the move fails", async () => {
    removeAnswer = "throw";
    const res = await postTo("/applications/remove", { applicationId: A1 });
    expect([res.status, res.body.includes("secret")]).toEqual([503, false]);
  });
});

describe("POST /applications/put-back (NS-417)", () => {
  it("refuses no session with 401 and a bad id with 400, moving nothing", async () => {
    expect([
      (await postTo("/applications/put-back", { applicationId: A1 }, false)).status,
      (await postTo("/applications/put-back", { applicationId: "1 or 1=1" })).status,
      calls,
    ]).toEqual([401, 400, []]);
  });

  it("puts the application back in the queue", async () => {
    const res = await postTo("/applications/put-back", { applicationId: A1 });
    expect([res.status, JSON.parse(res.body), calls]).toEqual([
      200,
      { result: "put_back" },
      [["putBack", A1]],
    ]);
  });

  it("answers an application that isn't Paul's with 404", async () => {
    putBackAnswer = "not_found";
    const res = await postTo("/applications/put-back", { applicationId: A1 });
    expect([res.status, JSON.parse(res.body)]).toEqual([404, { error: "not_found" }]);
  });

  it("answers one Paul didn't remove, or that moved since, with 409", async () => {
    putBackAnswer = "not_removed";
    const res = await postTo("/applications/put-back", { applicationId: A1 });
    expect([res.status, JSON.parse(res.body)]).toEqual([409, { error: "not_removed" }]);
  });

  it("explains why restoring a linked copy would queue a second application", async () => {
    putBackAnswer = "linked_application";
    const res = await postTo("/applications/put-back", { applicationId: A1 });
    expect([res.status, JSON.parse(res.body)]).toEqual([409, { error: "linked_application" }]);
  });

  it("answers a job whose posting closed since with 409", async () => {
    putBackAnswer = "posting_closed";
    const res = await postTo("/applications/put-back", { applicationId: A1 });
    expect([res.status, JSON.parse(res.body)]).toEqual([409, { error: "posting_closed" }]);
  });

  it("answers 503 without the database's message when the move fails", async () => {
    putBackAnswer = "throw";
    const res = await postTo("/applications/put-back", { applicationId: A1 });
    expect([res.status, res.body.includes("secret")]).toEqual([503, false]);
  });
});

describe("POST /applications/keep (NS-405 slice 2)", () => {
  it("refuses no session with 401, starring nothing", async () => {
    const res = await postTo("/applications/keep", { applicationId: A1, kept: true }, false);
    expect([res.status, calls]).toEqual([401, []]);
  });

  it("stars an application and says it is kept", async () => {
    const res = await postTo("/applications/keep", { applicationId: A1, kept: true });
    expect([res.status, JSON.parse(res.body), calls]).toEqual([
      200,
      { kept: true },
      [["keep", A1, true]],
    ]);
  });

  it("refuses a bad id with 400, starring nothing", async () => {
    const res = await postTo("/applications/keep", { applicationId: "1 or 1=1", kept: true });
    expect([res.status, calls]).toEqual([400, []]);
  });

  it("answers an application that isn't Paul's with 404", async () => {
    keepAnswer = "not_found";
    const res = await postTo("/applications/keep", { applicationId: A1, kept: true });
    expect([res.status, JSON.parse(res.body)]).toEqual([404, { error: "not_found" }]);
  });

  it("answers 503 without the database's message when the star fails", async () => {
    keepAnswer = "throw";
    const res = await postTo("/applications/keep", { applicationId: A1, kept: true });
    expect([res.status, res.body.includes("secret")]).toEqual([503, false]);
  });

  it("marks a starred application on its timeline", async () => {
    keptIds = new Set([A1]);
    const res = await get(`/applications/timeline?id=${A1}`);
    expect(JSON.parse(res.body).application.kept).toBe(true);
  });

  it("answers an application not in the queue with 409", async () => {
    keepAnswer = "not_in_queue";
    const res = await postTo("/applications/keep", { applicationId: A1, kept: false });
    expect([res.status, JSON.parse(res.body)]).toEqual([409, { error: "not_in_queue" }]);
  });

  it("marks a starred application on GET /applications", async () => {
    keptIds = new Set([A1]);
    const items = JSON.parse((await get("/applications")).body).items;
    expect(items[0].kept).toBe(true);
  });

  it("still lists applications, none starred, when the star read fails", async () => {
    keptIds = "throw";
    const res = await get("/applications");
    expect([res.status, JSON.parse(res.body).items[0].kept]).toEqual([200, false]);
  });
});

describe("the time-left estimate on GET /applications (NS-337 slice 2)", () => {
  const STARTED = new Date("2026-12-01T10:00:00.000Z");
  const progressOf = async () => JSON.parse((await get("/applications")).body).items[0].progress;

  it("times each preparation step on the list and timeline even without a usual duration", async () => {
    row = { ...ROW, status: "queued" };
    ports.timeline = async () => ({ application: row, items: [] });
    starts = new Map([[A1, STARTED]]);
    usual = "throw";
    const tailoredAt = new Date(STARTED.getTime() + 90_000);
    for (const [step, at] of [
      ["tailoring", STARTED],
      ["filling", tailoredAt],
    ] as const) {
      facts = new Map([
        [
          A1,
          step === "tailoring"
            ? { tailored: false, needs: null }
            : { tailored: true, tailoredAt, needs: null },
        ],
      ]);
      const expected = { step, needs: null, stepStartedAt: at.toISOString() };
      expect(await progressOf()).toEqual(expected);
      const timeline = JSON.parse((await get(`/applications/timeline?id=${A1}`)).body);
      expect(timeline.application.progress).toEqual(expected);
    }
  });

  it("keeps the whole preparation estimate and never counts filling before a retry", async () => {
    row = { ...ROW, status: "queued" };
    starts = new Map([[A1, STARTED]]);
    facts = new Map([
      [A1, { tailored: true, tailoredAt: new Date(STARTED.getTime() - 60_000), needs: null }],
    ]);
    expect(await progressOf()).toMatchObject({
      step: "filling",
      stepStartedAt: STARTED.toISOString(),
      estimate: { startedAt: STARTED.toISOString(), usualMinutes: 6 },
    });
    row = { ...row, status: "package_ready" };
    expect(await progressOf()).toEqual({
      step: "filling",
      needs: null,
      stepStartedAt: STARTED.toISOString(),
    });
  });

  it("gives a queued application being prepared its start and the usual preparing time", async () => {
    row = { ...ROW, status: "queued" };
    facts = new Map([[A1, { tailored: true, needs: null }]]);
    starts = new Map([[A1, STARTED]]);
    expect(await progressOf()).toEqual({
      step: "filling",
      needs: null,
      estimate: { startedAt: "2026-12-01T10:00:00.000Z", usualMinutes: 6 },
    });
  });

  it("gives an application being sent the usual sending time", async () => {
    row = { ...ROW, status: "submitting" };
    starts = new Map([[A1, STARTED]]);
    expect((await progressOf()).estimate).toEqual({
      startedAt: "2026-12-01T10:00:00.000Z",
      usualMinutes: 2,
    });
  });

  it("gives no estimate to a step Northstar isn't working on", async () => {
    row = { ...ROW, status: "awaiting_approval" };
    starts = new Map([[A1, STARTED]]);
    expect(await progressOf()).toEqual({ step: "waiting", needs: null });
  });

  it("gives no estimate in the middle of preparing, when the stretch's start isn't known", async () => {
    row = { ...ROW, status: "package_ready" };
    facts = new Map([[A1, { tailored: true, needs: null }]]);
    starts = new Map([[A1, STARTED]]);
    expect(await progressOf()).toEqual({ step: "filling", needs: null });
  });

  it("gives no estimate to a stop for Paul", async () => {
    row = { ...ROW, status: "queued" };
    facts = new Map([[A1, { tailored: true, needs: { no_phone: 1 } }]]);
    starts = new Map([[A1, STARTED]]);
    expect(await progressOf()).toEqual({ step: "needs_you", needs: { no_phone: 1 } });
  });

  it("still gives the step, with no estimate, when the times can't be read", async () => {
    row = { ...ROW, status: "submitting" };
    starts = "throw";
    usual = "throw";
    expect(await progressOf()).toEqual({ step: "sending", needs: null });
  });
});

describe("estimated worker pickup on the application list and timeline", () => {
  const at = new Date(T.getTime() + 45_000);
  const pickup = { at: at.toISOString(), kind: "estimated" };
  const listRow = async () => JSON.parse((await get("/applications")).body).items[0];
  const timelineRow = async () =>
    JSON.parse((await get(`/applications/timeline?id=${A1}`)).body).application;

  beforeEach(() => {
    row = { ...ROW, status: "awaiting_approval" };
    ports.timeline = async () => ({ application: row, items: [] });
    ports.blockers = async () =>
      new Map([
        [
          A1,
          {
            stage: "approved_waiting",
            reasons: ["approved_queued"],
            queuedApproval: { requestId: "current-round", effectiveAt: T },
            retryAt: null,
          },
        ],
      ]);
    ports.pickups = async () => new Map([[A1, at]]);
  });

  it("includes an estimated next relay check for a ready approval on both routes", async () => {
    expect((await listRow()).pickup).toEqual(pickup);
    expect((await timelineRow()).pickup).toEqual(pickup);
  });

  it("dates a pending approval from its current request on the list and timeline", async () => {
    ports.blockers = async () =>
      new Map([
        [A1, { stage: "needs_approval", reasons: ["new_form"], retryAt: null, pendingSince: at }],
      ]);
    for (const item of [await listRow(), await timelineRow()]) {
      expect(item.pendingSince).toBe(at.toISOString());
      expect(item.updatedAt).toBe(T.toISOString());
      expect(item).not.toHaveProperty("readySince");
      expect(item).not.toHaveProperty("pickup");
    }
    ports.blockers = async () => new Map();
    expect(await listRow()).not.toHaveProperty("pendingSince");
  });

  it("keeps the ready time when there is no forecast, then reports actual pickup separately", async () => {
    const previews: unknown[] = [];
    ports.pickups = async (eligible) => {
      previews.push(eligible.approved);
      return new Map();
    };
    for (const item of [await listRow(), await timelineRow()]) {
      expect(item.readySince).toBe(T.toISOString());
      expect(item).not.toHaveProperty("pickedUpAt");
      expect(item).not.toHaveProperty("pickup");
      expect(JSON.stringify(item)).not.toContain("current-round");
    }
    const expected = [{ applicationId: A1, requestId: "current-round" }];
    expect(previews).toEqual([expected, expected]);
    row = { ...ROW, status: "submitting", pickedUpAt: at };
    for (const item of [await listRow(), await timelineRow()]) {
      expect(item.pickedUpAt).toBe(at.toISOString());
      expect(item).not.toHaveProperty("readySince");
      expect(item).not.toHaveProperty("pickup");
      expect(item.progress.step).toBe("sending");
    }
    row = { ...ROW, status: "confirmed", submittedAt: at };
    for (const item of [await listRow(), await timelineRow()]) {
      expect(item.submittedAt).toBe(at.toISOString());
    }
  });

  it("omits timing after any stop, a lost heartbeat, a failed read or a hold", async () => {
    running = false;
    expect((await listRow()).pickup).toBeUndefined();
    running = true;
    ports.failures = async () =>
      new Map([
        [
          A1,
          [
            {
              deadLetterId: "stopped",
              kind: "apply.submission",
              reasonCode: "gave_up_paced",
              subject: `application:${A1}`,
              attempts: 1,
              deadAt: T,
            },
          ],
        ],
      ]);
    expect((await timelineRow()).pickup).toBeUndefined();
    ports.failures = async () => {
      throw new Error("unavailable");
    };
    expect((await listRow()).pickup).toBeUndefined();
    ports.failures = async () => new Map();
    ports.blockers = async () =>
      new Map([
        [
          A1,
          {
            stage: "approved_waiting",
            reasons: ["sending_paused", "undo_window_open"],
            retryAt: at,
          },
        ],
      ]);
    expect((await listRow()).pickup).toBeUndefined();
    expect((await timelineRow()).blocker.retryAt).toBe(at.toISOString());
  });

  it("only estimates untouched preparation, without also showing elapsed work", async () => {
    row = { ...ROW, status: "queued" };
    facts = new Map([[A1, { tailored: false, needs: null }]]);
    starts = new Map([[A1, T]]);
    expect((await listRow()).pickup).toEqual(pickup);
    expect((await timelineRow()).progress).toEqual({ step: "tailoring", needs: null });
    preparing = false;
    expect((await listRow()).pickup).toBeUndefined();
    preparing = true;
    facts.set(A1, { tailored: true, needs: null });
    expect((await listRow()).pickup).toBeUndefined();
    facts.set(A1, { tailored: false, needs: { no_contact: 1 } });
    expect((await listRow()).pickup).toBeUndefined();
  });

  it("keeps both responses readable when timing fails", async () => {
    ports.pickups = async () => {
      throw new Error("timing unavailable");
    };
    for (const item of [await listRow(), await timelineRow()]) {
      expect(item.pickup).toBeUndefined();
      expect(item.blocker.reasons).toEqual(["approved_queued"]);
    }
  });
});

describe("submission stops and open failures on GET /applications and /applications/timeline", () => {
  it("links a related thread for a pressed stop without marking the application submitted", async () => {
    row = { ...ROW, status: "needs_human" };
    ports.timeline = async () => ({ application: row, items: [] });
    ports.stops = async () =>
      new Map([
        [A1, { reason: "no_confirmation", pressed: true, steps: null, relatedThreadId: "abcdef" }],
      ]);
    const app = JSON.parse((await get(`/applications/timeline?id=${A1}`)).body).application;
    expect(app.status).toBe("needs_human");
    expect(app.stop).toEqual({
      reason: "no_confirmation",
      pressed: true,
      relatedThreadId: "abcdef",
    });
  });

  // NS-562 (ADR-0094): the stop's code for the site's answer, as the reader gave it.
  it.each([
    ["a listed code", "lever_guard_refused", "lever_guard_refused"],
    ["an unreadable value", "unreadable", "unreadable"],
    ["no answer", undefined, undefined],
  ] as const)("returns the site's answer on the stop for %s", async (_name, stored, shown) => {
    const answerServer = createServer();
    await new Promise<void>((done) => answerServer.listen(0, "127.0.0.1", done));
    try {
      const sessions = createSessions(() => 0);
      const cookie = `ns_session=${sessions.open().token}`;
      const config: ApiConfig = {
        signinKeySha256: HASH,
        port: portOf(answerServer),
        webOrigin: WEB,
      };
      const stoppedRow = { ...ROW, status: "needs_human" as const };
      answerServer.on(
        "request",
        createApi({
          config,
          sessions,
          extra: pipelineEndpoints({
            list: async () => [stoppedRow],
            timeline: async (id) => (id === A1 ? { application: stoppedRow, items: [] } : null),
            metrics: async () => pipelineMetrics([]),
            stops: async () =>
              new Map([
                [
                  A1,
                  {
                    reason: "no_confirmation" as const,
                    pressed: true,
                    steps: null,
                    ...(stored === undefined ? {} : { siteAnswer: stored }),
                  },
                ],
              ]),
          }),
        }),
      );
      const res = await send(answerServer, {
        method: "GET",
        path: `/applications/timeline?id=${A1}`,
        headers: { cookie },
      });
      const stop = JSON.parse(res.body).application.stop;
      expect([res.status, stop.siteAnswer, "siteAnswer" in stop]).toEqual([
        200,
        shown,
        shown !== undefined,
      ]);
    } finally {
      await new Promise<void>((done) => answerServer.close(() => done()));
    }
  });

  it("includes diagnostic stop codes and open failures when ports are bound", async () => {
    const stopServer = createServer();
    await new Promise<void>((done) => stopServer.listen(0, "127.0.0.1", done));
    try {
      const sessions = createSessions(() => 0);
      const stopCookie = `ns_session=${sessions.open().token}`;
      const config: ApiConfig = {
        signinKeySha256: HASH,
        port: portOf(stopServer),
        webOrigin: WEB,
      };
      const stoppedRow = { ...ROW, status: "needs_human" as const };
      stopServer.on(
        "request",
        createApi({
          config,
          sessions,
          extra: pipelineEndpoints({
            list: async () => [stoppedRow],
            timeline: async (id) => (id === A1 ? { application: stoppedRow, items: [] } : null),
            metrics: async () => pipelineMetrics([]),
            stops: async () =>
              new Map([
                [
                  A1,
                  {
                    reason: "driver_error",
                    pressed: false,
                    steps: [{ step: "open", outcome: "timed_out" }],
                  },
                ],
              ]),
            failures: async () =>
              new Map([
                [
                  A1,
                  [
                    {
                      deadLetterId: "4d1e2a10-6b2c-4f0e-8a51-7c2b9d0e1f01",
                      kind: "apply.submission",
                      subject: `application:${A1}`,
                      reasonCode: "gave_up_daily_cap_reached",
                      attempts: 3,
                      deadAt: T,
                    },
                  ],
                ],
              ]),
          }),
        }),
      );
      const listRes = await send(stopServer, {
        method: "GET",
        path: "/applications",
        headers: { cookie: stopCookie },
      });
      const tlRes = await send(stopServer, {
        method: "GET",
        path: `/applications/timeline?id=${A1}`,
        headers: { cookie: stopCookie },
      });
      const listBody = JSON.parse(listRes.body);
      const tlBody = JSON.parse(tlRes.body);
      expect([
        listRes.status,
        listBody.items[0].stop,
        listBody.items[0].openFailure.reasonCode,
        tlRes.status,
        tlBody.application.stop,
        tlBody.openFailures.map((f: { reasonCode: string }) => f.reasonCode),
      ]).toEqual([
        200,
        { reason: "driver_error", pressed: false, steps: [{ step: "open", outcome: "timed_out" }] },
        "gave_up_daily_cap_reached",
        200,
        { reason: "driver_error", pressed: false, steps: [{ step: "open", outcome: "timed_out" }] },
        ["gave_up_daily_cap_reached"],
      ]);
    } finally {
      await new Promise<void>((done) => stopServer.close(() => done()));
    }
  });

  it("includes auto-submit blockers on awaiting_approval applications when blockers port is bound", async () => {
    const blockerServer = createServer();
    await new Promise<void>((done) => blockerServer.listen(0, "127.0.0.1", done));
    try {
      const sessions = createSessions(() => 0);
      const blockerCookie = `ns_session=${sessions.open().token}`;
      const config: ApiConfig = {
        signinKeySha256: HASH,
        port: portOf(blockerServer),
        webOrigin: WEB,
      };
      const waitingRow = { ...ROW, status: "awaiting_approval" as const };
      const retryAt = new Date("2026-11-25T12:02:00Z");
      blockerServer.on(
        "request",
        createApi({
          config,
          sessions,
          extra: pipelineEndpoints({
            list: async () => [waitingRow],
            timeline: async (id) => (id === A1 ? { application: waitingRow, items: [] } : null),
            metrics: async () => pipelineMetrics([]),
            blockers: async () =>
              new Map([
                [
                  A1,
                  {
                    stage: "approved_waiting" as const,
                    reasons: ["sending_paused", "undo_window_open"] as const,
                    retryAt,
                  },
                ],
              ]),
          }),
        }),
      );
      const listRes = await send(blockerServer, {
        method: "GET",
        path: "/applications",
        headers: { cookie: blockerCookie },
      });
      const tlRes = await send(blockerServer, {
        method: "GET",
        path: `/applications/timeline?id=${A1}`,
        headers: { cookie: blockerCookie },
      });
      const listBody = JSON.parse(listRes.body);
      const tlBody = JSON.parse(tlRes.body);
      expect([
        listRes.status,
        listBody.items[0].blocker,
        tlRes.status,
        tlBody.application.blocker,
      ]).toEqual([
        200,
        {
          stage: "approved_waiting",
          reasons: ["sending_paused", "undo_window_open"],
          retryAt: retryAt.toISOString(),
        },
        200,
        {
          stage: "approved_waiting",
          reasons: ["sending_paused", "undo_window_open"],
          retryAt: retryAt.toISOString(),
        },
      ]);
    } finally {
      await new Promise<void>((done) => blockerServer.close(() => done()));
    }
  });

  it("includes skipReason on withdrawn applications skipped because of a CAPTCHA", async () => {
    const skipServer = createServer();
    await new Promise<void>((done) => skipServer.listen(0, "127.0.0.1", done));
    try {
      const sessions = createSessions(() => 0);
      const skipCookie = `ns_session=${sessions.open().token}`;
      const config: ApiConfig = {
        signinKeySha256: HASH,
        port: portOf(skipServer),
        webOrigin: WEB,
      };
      const skippedRow = { ...ROW, status: "withdrawn" as const };
      skipServer.on(
        "request",
        createApi({
          config,
          sessions,
          extra: pipelineEndpoints({
            list: async () => [skippedRow],
            timeline: async (id) => (id === A1 ? { application: skippedRow, items: [] } : null),
            metrics: async () => pipelineMetrics([]),
            skipReasons: async () => new Map([[A1, "captcha"]]),
          }),
        }),
      );
      const listRes = await send(skipServer, {
        method: "GET",
        path: "/applications",
        headers: { cookie: skipCookie },
      });
      const tlRes = await send(skipServer, {
        method: "GET",
        path: `/applications/timeline?id=${A1}`,
        headers: { cookie: skipCookie },
      });
      expect([
        listRes.status,
        JSON.parse(listRes.body).items[0].skipReason,
        tlRes.status,
        JSON.parse(tlRes.body).application.skipReason,
      ]).toEqual([200, "captcha", 200, "captcha"]);
    } finally {
      await new Promise<void>((done) => skipServer.close(() => done()));
    }
  });
});
