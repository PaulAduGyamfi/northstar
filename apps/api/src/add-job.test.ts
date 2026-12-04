import { createServer, type Server } from "node:http";
import { HeldBack } from "@northstar/llm";
import type { IngestResult } from "@northstar/sources";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { type AddJobPorts, addJobEndpoint } from "./add-job.js";
import type { ApiConfig } from "./config.js";
import { createApi } from "./server.js";
import { createSessions } from "./sessions.js";
import { portOf, type Sent, send } from "./test/http.js";

// POST /jobs/add (NS-323) over a real http server, with the ingest paths faked. Synthetic data
// only: an invented company and example.com links.
const SIGNIN = "62af8704764faf8ea82fc61ce9c4c3908b6cb97d463a634e9e587d7c885db0ef"; // sha256("test-key")
const WEB = "http://northstar.localhost:3100";
const ATS_LINK = "https://boards.greenhouse.io/globex/jobs/123";
const OWN_SITE = "https://jobs.example.com/postings/123";
const LINKEDIN = "https://www.linkedin.com/jobs/view/123";

const saved = (status: "created" | "unchanged", jobId: string): IngestResult => ({
  status,
  jobId,
  method: "ats_api",
  found: ["title", "company"],
  missing: [],
  dropped: [],
  record: null,
});

let server: Server;
let cookie: string;
let calls: string[];
let byUrl: AddJobPorts["byUrl"];
let byText: AddJobPorts["byText"];
let score: AddJobPorts["score"];
let job: AddJobPorts["job"];
let recordAdded: (jobId: string) => Promise<unknown>;
let addedIds: string[];
let pipelineOn: boolean;

const goodJob = (jobId: string) => ({
  title: `Platform Engineer​ ${jobId}`,
  company: "Globex",
  fit: { score: 88, band: "queue" as const },
  applied: false,
  open: true,
  draft: false,
});

beforeEach(async () => {
  calls = [];
  byUrl = async () => saved("created", "job-1");
  byText = async () => saved("created", "job-2");
  score = async () => {};
  job = async (jobId) => goodJob(jobId);
  addedIds = [];
  recordAdded = async (jobId) => {
    addedIds.push(jobId);
  };
  pipelineOn = true;
  const ports: AddJobPorts = {
    byUrl: (url) => {
      calls.push(`url ${url}`);
      return byUrl(url);
    },
    byText: (url, text) => {
      calls.push(`text ${url} ${text.length}`);
      return byText(url, text);
    },
    score: () => {
      calls.push("score");
      return score();
    },
    job: (jobId) => job(jobId),
    recordAdded: (jobId) => recordAdded(jobId),
    pipelineOn: async () => pipelineOn,
  };
  const sessions = createSessions(() => 0);
  cookie = `ns_session=${sessions.open().token}`;
  server = createServer();
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  const config: ApiConfig = { signinKeySha256: SIGNIN, port: portOf(server), webOrigin: WEB };
  server.on("request", createApi({ config, sessions, extra: [addJobEndpoint(ports)] }));
});

afterEach(async () => {
  await new Promise<void>((done) => server.close(() => done()));
});

const post = (body: unknown, withCookie = true): Promise<Sent> =>
  send(server, {
    method: "POST",
    path: "/jobs/add",
    headers: { "content-type": "application/json", origin: WEB, ...(withCookie ? { cookie } : {}) },
    body: JSON.stringify(body),
  });

const EMPTY = {
  askWhy: null,
  jobId: null,
  title: null,
  company: null,
  fit: null,
  applied: false,
  prepares: false,
  canPrepare: false,
  draft: false,
};
const body = (res: Sent) => JSON.parse(res.body);

describe("who may call it", () => {
  it("refuses a request without a session with 401 and reads nothing", async () => {
    const res = await post({ url: ATS_LINK }, false);
    expect([res.status, calls]).toEqual([401, []]);
  });
});

describe("a job site's link", () => {
  it("is saved through the site's own API, scored, and answered with its title and fit", async () => {
    const res = await post({ url: ATS_LINK });
    expect([res.status, body(res), calls]).toEqual([
      200,
      {
        ...EMPTY,
        status: "saved",
        jobId: "job-1",
        // Hidden characters in posting text are removed before it reaches the page.
        title: "Platform Engineer job-1",
        company: "Globex",
        fit: { score: 88, band: "queue" },
        prepares: true,
      },
      [`url ${ATS_LINK}`, "score"],
    ]);
  });

  it("remembers that Paul added it, on a save and on a second paste (NS-338)", async () => {
    await post({ url: ATS_LINK });
    byUrl = async () => saved("unchanged", "job-1");
    await post({ url: ATS_LINK });
    expect(addedIds).toEqual(["job-1", "job-1"]);
  });

  it("says a job saved without its title or company is a draft (NS-338)", async () => {
    job = async () => ({ ...goodJob("job-1"), title: null, fit: null, open: false, draft: true });
    const b = body(await post({ url: ATS_LINK }));
    expect([b.status, b.draft, b.title, b.fit]).toEqual(["saved", true, null, null]);
  });

  it("still answers saved when remembering who added it fails", async () => {
    recordAdded = async () => {
      throw new TypeError("no database");
    };
    const res = await post({ url: ATS_LINK });
    expect([res.status, body(res).status]).toEqual([200, "saved"]);
  });

  it("remembers nothing when nothing was saved", async () => {
    byUrl = async () => ({ status: "not_a_job" }) as Awaited<ReturnType<AddJobPorts["byUrl"]>>;
    await post({ url: ATS_LINK });
    expect(addedIds).toEqual([]);
  });

  it("says a second paste was already saved", async () => {
    byUrl = async () => saved("unchanged", "job-1");
    expect(body(await post({ url: ATS_LINK })).status).toBe("already_saved");
  });

  it("offers Paul the choice, not a promise, while the job pipeline is off", async () => {
    pipelineOn = false;
    const b = body(await post({ url: ATS_LINK }));
    expect([b.prepares, b.canPrepare]).toEqual([false, true]);
  });

  it("promises and offers nothing below the queue band", async () => {
    job = async (id) => ({ ...goodJob(id), fit: { score: 61, band: "suggest" } });
    const b = body(await post({ url: ATS_LINK }));
    expect([b.prepares, b.canPrepare]).toEqual([false, false]);
  });

  it("promises nothing for a job that already has its application, and says so", async () => {
    job = async (id) => ({ ...goodJob(id), applied: true });
    const b = body(await post({ url: ATS_LINK }));
    expect([b.applied, b.prepares, b.canPrepare]).toEqual([true, false, false]);
  });

  it("promises nothing for a job whose posting is closed", async () => {
    job = async (id) => ({ ...goodJob(id), open: false });
    const b = body(await post({ url: ATS_LINK }));
    expect([b.prepares, b.canPrepare]).toEqual([false, false]);
  });

  it("asks for the description, saying the site couldn't be read, and uses it when given", async () => {
    byUrl = async () => ({ status: "failed", reason: "ats answered 503" });
    expect(body(await post({ url: ATS_LINK }))).toEqual({
      ...EMPTY,
      status: "needs_text",
      askWhy: "unreadable",
    });
    const second = await post({ url: ATS_LINK, text: "Platform Engineer at Globex" });
    expect(body(second).status).toBe("saved");
    expect(calls).toEqual([`url ${ATS_LINK}`, `url ${ATS_LINK}`, `text ${ATS_LINK} 27`, "score"]);
  });
});

describe("a sign-in site's link", () => {
  it("is never read: without text it asks for the description", async () => {
    const res = await post({ url: LINKEDIN });
    expect([body(res), calls]).toEqual([{ ...EMPTY, status: "needs_text", askWhy: "sign_in" }, []]);
  });

  it("is saved from the pasted description only", async () => {
    const res = await post({ url: LINKEDIN, text: "Platform Engineer at Globex" });
    expect([body(res).status, calls]).toEqual(["saved", [`text ${LINKEDIN} 27`, "score"]]);
  });
});

describe("any other link", () => {
  it("is never fetched by the server: without text it asks for the description", async () => {
    const res = await post({ url: OWN_SITE, text: "   " });
    expect([body(res), calls]).toEqual([
      { ...EMPTY, status: "needs_text", askWhy: "not_opened" },
      [],
    ]);
  });

  it("answers bad_link for something that isn't a web link, reading nothing", async () => {
    const res = await post({ url: "javascript:alert(1)" });
    expect([body(res).status, calls]).toEqual(["bad_link", []]);
  });

  it("answers not_a_job when the description isn't a job", async () => {
    byText = async () => ({ status: "not_a_job", record: null });
    const res = await post({ url: OWN_SITE, text: "A recipe for soup" });
    expect([body(res).status, calls]).toEqual(["not_a_job", [`text ${OWN_SITE} 17`]]);
  });

  it("answers failed with no reason at all when saving fails", async () => {
    byText = async () => ({ status: "failed", reason: "secret detail from https://example.com" });
    const res = await post({ url: OWN_SITE, text: "Platform Engineer at Globex" });
    expect([res.status, body(res)]).toEqual([200, { ...EMPTY, status: "failed" }]);
    expect(res.body).not.toContain("secret detail");
  });

  it("answers 503 paused when the AI help is held back", async () => {
    byText = async () => {
      throw new HeldBack("kill_switch", "agent:job-extract");
    };
    const res = await post({ url: OWN_SITE, text: "Platform Engineer at Globex" });
    expect([res.status, body(res)]).toEqual([503, { error: "paused" }]);
  });
});

describe("when a step after saving fails", () => {
  it("still answers saved, with the score, when the scoring pass throws", async () => {
    score = async () => {
      throw new Error("database is down");
    };
    const b = body(await post({ url: ATS_LINK }));
    expect([b.status, b.jobId, b.fit]).toEqual(["saved", "job-1", { score: 88, band: "queue" }]);
  });

  it("still answers saved, promising nothing, when the job can't be read back", async () => {
    job = async () => {
      throw new Error("database is down");
    };
    expect(body(await post({ url: ATS_LINK }))).toEqual({
      ...EMPTY,
      status: "saved",
      jobId: "job-1",
    });
  });
});
