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
let pipelineOn: boolean;
let band: "queue" | "suggest" | "skip";

beforeEach(async () => {
  calls = [];
  byUrl = async () => saved("created", "job-1");
  byText = async () => saved("created", "job-2");
  pipelineOn = true;
  band = "queue";
  const ports: AddJobPorts = {
    byUrl: (url) => {
      calls.push(`url ${url}`);
      return byUrl(url);
    },
    byText: (url, text) => {
      calls.push(`text ${url} ${text.length}`);
      return byText(url, text);
    },
    score: async () => {
      calls.push("score");
    },
    job: async (jobId) => ({
      title: `Platform Engineer​ ${jobId}`,
      company: "Globex",
      fit: { score: 88, band },
    }),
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

const NEEDS = {
  status: "needs_text",
  jobId: null,
  title: null,
  company: null,
  fit: null,
  prepares: false,
};

describe("who may call it", () => {
  it("refuses a request without a session with 401 and reads nothing", async () => {
    const res = await post({ url: ATS_LINK }, false);
    expect([res.status, calls]).toEqual([401, []]);
  });
});

describe("a job site's link", () => {
  it("is saved through the site's own API, scored, and answered with its title and fit", async () => {
    const res = await post({ url: ATS_LINK });
    expect([res.status, JSON.parse(res.body), calls]).toEqual([
      200,
      {
        status: "saved",
        signIn: false,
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

  it("says a second paste was already saved", async () => {
    byUrl = async () => saved("unchanged", "job-1");
    const res = await post({ url: ATS_LINK });
    expect(JSON.parse(res.body).status).toBe("already_saved");
  });

  it("doesn't promise an application while the job pipeline is off", async () => {
    pipelineOn = false;
    const res = await post({ url: ATS_LINK });
    expect(JSON.parse(res.body).prepares).toBe(false);
  });

  it("doesn't promise an application below the queue band", async () => {
    band = "suggest";
    const res = await post({ url: ATS_LINK });
    expect(JSON.parse(res.body).prepares).toBe(false);
  });

  it("asks for the description when the site's API can't read it, and uses it when given", async () => {
    byUrl = async () => ({ status: "failed", reason: "ats answered 503" });
    const first = await post({ url: ATS_LINK });
    expect(JSON.parse(first.body)).toEqual({ ...NEEDS, signIn: false });
    const second = await post({ url: ATS_LINK, text: "Platform Engineer at Globex" });
    expect(JSON.parse(second.body).status).toBe("saved");
    expect(calls).toEqual([`url ${ATS_LINK}`, `url ${ATS_LINK}`, `text ${ATS_LINK} 27`, "score"]);
  });
});

describe("a sign-in site's link", () => {
  it("is never read: without text it asks for the description", async () => {
    const res = await post({ url: LINKEDIN });
    expect([JSON.parse(res.body), calls]).toEqual([{ ...NEEDS, signIn: true }, []]);
  });

  it("is saved from the pasted description only", async () => {
    const res = await post({ url: LINKEDIN, text: "Platform Engineer at Globex" });
    expect([JSON.parse(res.body).status, calls]).toEqual([
      "saved",
      [`text ${LINKEDIN} 27`, "score"],
    ]);
  });
});

describe("any other link", () => {
  it("is never fetched by the server: without text it asks for the description", async () => {
    const res = await post({ url: OWN_SITE, text: "   " });
    expect([JSON.parse(res.body), calls]).toEqual([{ ...NEEDS, signIn: false }, []]);
  });

  it("answers bad_link for something that isn't a web link, reading nothing", async () => {
    const res = await post({ url: "javascript:alert(1)" });
    expect([JSON.parse(res.body).status, calls]).toEqual(["bad_link", []]);
  });

  it("answers not_a_job when the description isn't a job", async () => {
    byText = async () => ({ status: "not_a_job", record: null });
    const res = await post({ url: OWN_SITE, text: "A recipe for soup" });
    expect([JSON.parse(res.body).status, calls]).toEqual(["not_a_job", [`text ${OWN_SITE} 17`]]);
  });

  it("answers 503 paused when the AI help is held back", async () => {
    byText = async () => {
      throw new HeldBack("kill_switch", "agent:job-extract");
    };
    const res = await post({ url: OWN_SITE, text: "Platform Engineer at Globex" });
    expect([res.status, JSON.parse(res.body)]).toEqual([503, { error: "paused" }]);
  });
});
