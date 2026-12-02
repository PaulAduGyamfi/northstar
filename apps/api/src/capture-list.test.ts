import { createServer, type Server } from "node:http";
import { HeldBack } from "@northstar/llm";
import type { IngestResult } from "@northstar/sources";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  type CaptureListPorts,
  captureListEndpoint,
  LIST_TIME_BUDGET_MS,
  MAX_CARD_TEXT,
} from "./capture-list.js";
import type { ApiConfig } from "./config.js";
import { createApi } from "./server.js";
import { createSessions } from "./sessions.js";
import { portOf, type Sent, send } from "./test/http.js";

// POST /jobs/capture-list (NS-329) over a real http server, with the ingest paths faked and a
// fake store that remembers what was saved, so a second click can find it. Synthetic data only:
// made-up keys, invented companies, example.com links.
const SIGNIN = "62af8704764faf8ea82fc61ce9c4c3908b6cb97d463a634e9e587d7c885db0ef"; // sha256("test-key")
const EXT_TOKEN = "test-extension-token";
const EXT_HASH = "2f50a0607c1fb6606c98272169b134502f7c188b1e17f3d1579320aa3e3fb6c4"; // sha256(EXT_TOKEN)
const WEB = "http://northstar.localhost:3100";
const EXT_ORIGIN = `chrome-extension://${"a".repeat(32)}`;

// A list page's cards: two on a known ATS, two on the list site's own pages, one on LinkedIn.
const ATS_1 = "https://boards.greenhouse.io/globex/jobs/101";
const ATS_2 = "https://jobs.lever.co/initech/2b7c9d1e-0000-4000-8000-000000000002";
const OWN_1 = "https://list.example.com/jobs/info/aaa111";
const OWN_2 = "https://list.example.com/jobs/info/bbb222";
const LINKEDIN = "https://www.linkedin.com/jobs/view/123";

const card = (url: string, title = "Engineer") => ({
  url,
  title,
  text: `${title}\nExample Co\nRemote · Full time`,
});

let server: Server;
let calls: string[];
let saved: Set<string>;
let scored: number;
let clock: number;
let byUrl: CaptureListPorts["byUrl"];
let byText: CaptureListPorts["byText"];

// A fake store: the first save of a link creates a job, a later one finds it unchanged.
const store = (url: string, method: "ats_api" | "text"): IngestResult => {
  if (saved.has(url)) {
    return {
      status: "unchanged",
      jobId: url,
      method: null,
      found: [],
      missing: [],
      dropped: [],
      record: null,
    };
  }
  saved.add(url);
  return {
    status: "created",
    jobId: url,
    method,
    found: ["title"],
    missing: [],
    dropped: [],
    record: null,
  };
};

beforeEach(async () => {
  calls = [];
  saved = new Set();
  scored = 0;
  clock = 0;
  byUrl = async (url) => store(url, "ats_api");
  byText = async (url) => store(url, "text");
  const ports: CaptureListPorts = {
    byUrl: (url) => {
      calls.push(`url ${url}`);
      return byUrl(url);
    },
    byText: (url, text) => {
      calls.push(`text ${url} ${text.split("\n")[0]}`);
      return byText(url, text);
    },
    score: async () => {
      scored++;
    },
    now: () => clock,
  };
  server = createServer();
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  const config: ApiConfig = { signinKeySha256: SIGNIN, port: portOf(server), webOrigin: WEB };
  server.on(
    "request",
    createApi({
      config,
      sessions: createSessions(() => 0),
      extensionTokenSha256: EXT_HASH,
      extra: [captureListEndpoint(ports)],
    }),
  );
});

afterEach(async () => {
  await new Promise<void>((done) => server.close(() => done()));
});

const post = (body: unknown, headers: Record<string, string> = {}): Promise<Sent> =>
  send(server, {
    method: "POST",
    path: "/jobs/capture-list",
    headers: {
      "content-type": "application/json",
      origin: EXT_ORIGIN,
      authorization: `Bearer ${EXT_TOKEN}`,
      ...headers,
    },
    body: JSON.stringify(body),
  });

const LIST = [card(ATS_1), card(ATS_2), card(OWN_1), card(OWN_2), card(LINKEDIN)];

describe("POST /jobs/capture-list: who may call it", () => {
  it("refuses a request without the extension key, reading nothing", async () => {
    const res = await post({ cards: LIST }, { authorization: "" });
    expect(res.status).toBe(401);
    expect(calls).toEqual([]);
  });

  it("refuses a web page's Origin, even with the right key", async () => {
    const res = await post({ cards: LIST }, { origin: WEB });
    expect(res.status).toBe(403);
    expect(calls).toEqual([]);
  });

  it("refuses more than 50 cards and an empty list", async () => {
    const many = Array.from({ length: 51 }, (_, i) => card(`${OWN_1}${i}`));
    expect((await post({ cards: many })).status).toBe(400);
    expect((await post({ cards: [] })).status).toBe(400);
    expect(calls).toEqual([]);
  });

  it("refuses a card longer than a card", async () => {
    const res = await post({ cards: [{ url: OWN_1, text: "x".repeat(MAX_CARD_TEXT + 1) }] });
    expect(res.status).toBe(400);
    expect(calls).toEqual([]);
  });

  it("refuses a body over 512 KB", async () => {
    const res = await post({ cards: [card(OWN_1)], pad: "x".repeat(520 * 1024) });
    expect(res.status).toBe(413);
  });
});

describe("POST /jobs/capture-list: what it saves", () => {
  it("saves ATS links through the link and the rest from their card text, then scores once", async () => {
    const res = await post({ cards: LIST });
    expect(res.status).toBe(200);
    expect(JSON.parse(res.body)).toEqual({
      saved: 4,
      alreadySaved: 0,
      leftOut: 1,
      notJobs: 0,
      failed: 0,
      notTried: 0,
      stoppedBy: null,
    });
    // The card's own title leads its text; LinkedIn never reaches either path.
    expect(calls).toEqual([
      `url ${ATS_1}`,
      `url ${ATS_2}`,
      `text ${OWN_1} Engineer`,
      `text ${OWN_2} Engineer`,
    ]);
    expect(scored).toBe(1);
  });

  it("a second click saves nothing new and says they were already saved", async () => {
    await post({ cards: LIST });
    const res = await post({ cards: LIST });
    expect(JSON.parse(res.body)).toMatchObject({ saved: 0, alreadySaved: 4, leftOut: 1 });
    // Nothing new was stored, so no second scoring pass.
    expect(scored).toBe(1);
  });

  it("leaves out Indeed, Glassdoor, YC, Work at a Startup and links that aren't https, unread", async () => {
    const res = await post({
      cards: [
        card("https://www.indeed.com/viewjob?jk=1"),
        card("https://www.glassdoor.com/job-listing/1"),
        card("javascript:alert(1)"),
        card("ftp://list.example.com/jobs/1"),
        card("http://list.example.com/jobs/info/plain"),
        card("https://www.ycombinator.com/companies/example/jobs/1"),
        card("https://www.workatastartup.com/jobs/1"),
      ],
    });
    expect(JSON.parse(res.body)).toMatchObject({ saved: 0, leftOut: 7 });
    expect(calls).toEqual([]);
    expect(scored).toBe(0);
  });

  it("handles the same link twice in one list once", async () => {
    const res = await post({ cards: [card(OWN_1), card(OWN_1, "Engineer again")] });
    expect(JSON.parse(res.body)).toMatchObject({ saved: 1, alreadySaved: 0 });
    expect(calls).toEqual([`text ${OWN_1} Engineer`]);
  });

  it("doesn't put the title in twice when the card already starts with it", async () => {
    let sent = "";
    byText = async (url, text) => {
      sent = text;
      return store(url, "text");
    };
    await post({ cards: [card(OWN_1, "Engineer")] });
    expect(sent).toBe("Engineer\nExample Co\nRemote · Full time");
  });

  it("never saves a job site's link from the card's text, even when the site didn't answer", async () => {
    // The card's words are the list site's: saved under the link, they'd become that posting.
    byUrl = async () => ({ status: "failed", reason: "the page answered 503" });
    const res = await post({ cards: [card(ATS_1)] });
    expect(JSON.parse(res.body)).toMatchObject({ saved: 0, failed: 1 });
    expect(calls).toEqual([`url ${ATS_1}`]);
  });

  it("doesn't send a card's text to the model again when the ATS page wasn't a job", async () => {
    byUrl = async () => ({ status: "not_a_job", record: null });
    const res = await post({ cards: [card(ATS_1)] });
    expect(JSON.parse(res.body)).toMatchObject({ saved: 0, notJobs: 1 });
    expect(calls).toEqual([`url ${ATS_1}`]);
  });

  it("answers a second list with 409 while the first is still saving, then takes the next", async () => {
    let release = () => {};
    const gate = new Promise<void>((done) => {
      release = done;
    });
    byText = async (url) => {
      await gate;
      return store(url, "text");
    };
    const first = post({ cards: [card(OWN_1)] });
    // Let the first request reach its card before the second arrives.
    while (calls.length === 0) await new Promise((r) => setImmediate(r));
    const second = await post({ cards: [card(OWN_2)] });
    expect(second.status).toBe(409);
    release();
    expect((await first).status).toBe(200);
    expect((await post({ cards: [card(OWN_2)] })).status).toBe(200);
  });

  it("counts a merge as already saved and still scores", async () => {
    byText = async (url) => ({
      status: "merged",
      jobId: url,
      method: "text",
      found: [],
      missing: [],
      dropped: [],
      record: null,
    });
    const res = await post({ cards: [card(OWN_1)] });
    expect(JSON.parse(res.body)).toMatchObject({ saved: 0, alreadySaved: 1 });
    expect(scored).toBe(1);
  });

  it("counts cards that aren't jobs and failed reads, and goes on to the next card", async () => {
    byText = async (url) => {
      if (url === OWN_1) return { status: "not_a_job", record: null };
      if (url === OWN_2) throw new TypeError("a bug");
      return store(url, "text");
    };
    const res = await post({ cards: [card(OWN_1), card(OWN_2), card(`${OWN_2}x`)] });
    expect(JSON.parse(res.body)).toMatchObject({ saved: 1, notJobs: 1, failed: 1 });
  });

  it("stops the list when AI help is paused and counts the cards not tried", async () => {
    byText = async (url) => {
      if (url === OWN_2) throw new HeldBack("kill_switch", "agent:job-extract");
      return store(url, "text");
    };
    const res = await post({ cards: [card(OWN_1), card(OWN_2), card(`${OWN_2}x`)] });
    expect(JSON.parse(res.body)).toMatchObject({ saved: 1, notTried: 2, stoppedBy: "paused" });
    expect(calls).toHaveLength(2);
  });

  it("starts no new card after four minutes, so the answer beats the extension's wait", async () => {
    byText = async (url) => {
      clock += LIST_TIME_BUDGET_MS / 2;
      return store(url, "text");
    };
    const res = await post({ cards: [card(OWN_1), card(OWN_2), card(`${OWN_2}x`)] });
    expect(JSON.parse(res.body)).toMatchObject({ saved: 2, notTried: 1, stoppedBy: "time" });
  });

  it("answers even when the scoring pass fails", async () => {
    const ports: CaptureListPorts = {
      byUrl,
      byText,
      score: async () => {
        throw new Error("database down");
      },
    };
    await new Promise<void>((done) => server.close(() => done()));
    server = createServer();
    await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
    const config: ApiConfig = { signinKeySha256: SIGNIN, port: portOf(server), webOrigin: WEB };
    server.on(
      "request",
      createApi({
        config,
        sessions: createSessions(() => 0),
        extensionTokenSha256: EXT_HASH,
        extra: [captureListEndpoint(ports)],
      }),
    );
    const res = await post({ cards: [card(OWN_1)] });
    expect(res.status).toBe(200);
    expect(JSON.parse(res.body)).toMatchObject({ saved: 1 });
  });
});
