import { createServer, type Server } from "node:http";
import type { ThesisProfile, ThesisView } from "@northstar/db";
import { type CallRecord, HeldBack } from "@northstar/llm";
import type { ThesisDraftResult } from "@northstar/profile";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { ApiConfig } from "./config.js";
import { createApi } from "./server.js";
import { createSessions } from "./sessions.js";
import { portOf, type Sent, send } from "./test/http.js";
import { type ThesisPorts, thesisEndpoints } from "./thesis.js";

// A call record as the gateway gives it; its fields never reach the page.
const RECORD = {} as CallRecord;

// The one-line thesis in the app (NS-324 slice 2c) over a real http server, with the database
// faked. Invented roles and lines only.
const HASH = "62af8704764faf8ea82fc61ce9c4c3908b6cb97d463a634e9e587d7c885db0ef"; // sha256("test-key")
const EXT_HASH = "2f50a0607c1fb6606c98272169b134502f7c188b1e17f3d1579320aa3e3fb6c4";
const WEB = "http://northstar.localhost:3100";

const LATENCY = "6f1c3b9e-1d2a-4c3b-8a4e-0f1e2d3c4b5a";
const MENTOR = "7a2d4c0f-2e3b-4d4c-9b5f-1a2b3c4d5e6f";
const OTHER = "8b3e5d1a-3f4c-4e5d-8c6a-2b3c4d5e6f7a";

const PROFILE: ThesisProfile = {
  roles: [
    {
      employer: "Initech",
      title: "Backend Engineer",
      startMonth: "2020-01",
      endMonth: null,
      current: true,
    },
  ],
  atoms: [
    { id: LATENCY, roleId: null, quote: "Cut payment latency by 80% for 2 million users" },
    { id: MENTOR, roleId: null, quote: "Mentored four new engineers" },
  ],
  skills: ["Postgres"],
};

const GOOD = "Backend engineer at Initech who cut payment latency by 80%.";

let server: Server;
let cookie: string;
let saved: { text: string; atomIds: string[] }[];
let profile: ThesisProfile | null;
let current: ThesisView | null;
let notCurrent: boolean;
let failReads: boolean;
let drafted: () => Promise<ThesisDraftResult>;
let draftCalls: number;

beforeEach(async () => {
  saved = [];
  profile = PROFILE;
  current = null;
  notCurrent = false;
  failReads = false;
  draftCalls = 0;
  drafted = async () => ({ kind: "drafted", theses: [], dropped: 0, record: RECORD });
  const ports: ThesisPorts = {
    month: () => "2026-12",
    profile: async () => {
      if (failReads) throw new Error("database down: Initech");
      return profile;
    },
    current: async () => current,
    save: async (text, atomIds) => {
      if (notCurrent) return { ok: false, error: { kind: "AtomNotCurrent", atomIds } };
      saved.push({ text, atomIds });
      return { ok: true, version: 2, saved: true };
    },
    draft: async () => {
      draftCalls++;
      return drafted();
    },
  };
  const sessions = createSessions(() => 0);
  cookie = `ns_session=${sessions.open().token}`;
  server = createServer();
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  const config: ApiConfig = { signinKeySha256: HASH, port: portOf(server), webOrigin: WEB };
  server.on(
    "request",
    createApi({ config, sessions, extensionTokenSha256: EXT_HASH, extra: thesisEndpoints(ports) }),
  );
});

afterEach(async () => {
  await new Promise<void>((done) => server.close(() => done()));
});

const get = (path: string, withCookie = true): Promise<Sent> =>
  send(server, { method: "GET", path, headers: withCookie ? { cookie } : {} });

const post = (path: string, body: unknown, withCookie = true): Promise<Sent> =>
  send(server, {
    method: "POST",
    path,
    headers: {
      "content-type": "application/json",
      origin: WEB,
      ...(withCookie ? { cookie } : {}),
    },
    body: JSON.stringify(body),
  });

describe("who may call them", () => {
  it("refuses both endpoints without a session with 401, storing nothing", async () => {
    expect([
      (await get("/profile/thesis", false)).status,
      (await post("/profile/thesis", { text: GOOD, atomIds: [LATENCY] }, false)).status,
    ]).toEqual([401, 401]);
    expect(saved).toEqual([]);
  });
});

describe("GET /profile/thesis", () => {
  it("gives the resume's lines and the current thesis with the lines it cites", async () => {
    current = { version: 1, text: GOOD, atomIds: [LATENCY], approvedAt: new Date(0) };
    const res = await get("/profile/thesis");
    expect([res.status, JSON.parse(res.body)]).toEqual([
      200,
      {
        hasResume: true,
        lines: [
          { id: LATENCY, text: "Cut payment latency by 80% for 2 million users" },
          { id: MENTOR, text: "Mentored four new engineers" },
        ],
        current: { text: GOOD, atomIds: [LATENCY] },
        headline: { status: "ready", text: GOOD },
      },
    ]);
  });

  it("gives no headline before a thesis is saved", async () => {
    expect(JSON.parse((await get("/profile/thesis")).body).headline).toBeNull();
  });

  it("marks the headline stale, without its words, once a cited line left the resume", async () => {
    current = { version: 1, text: GOOD, atomIds: [OTHER], approvedAt: new Date(0) };
    const body = (await get("/profile/thesis")).body;
    expect(JSON.parse(body).headline).toEqual({ status: "stale" });
    expect(body.split(GOOD).length).toBe(2);
  });

  it("marks the headline stale once its number lost its backing", async () => {
    current = { version: 1, text: GOOD, atomIds: [LATENCY], approvedAt: new Date(0) };
    profile = {
      ...PROFILE,
      atoms: [{ id: LATENCY, roleId: null, quote: "Cut payment latency for 2 million users" }],
    };
    expect(JSON.parse((await get("/profile/thesis")).body).headline).toEqual({ status: "stale" });
  });

  it("says when there is no resume to cite", async () => {
    profile = null;
    expect(JSON.parse((await get("/profile/thesis")).body)).toEqual({
      hasResume: false,
      lines: [],
      current: null,
      headline: null,
    });
  });

  it("answers 503 unavailable when the database can't be read, never its text", async () => {
    failReads = true;
    const res = await get("/profile/thesis");
    expect([res.status, JSON.parse(res.body)]).toEqual([503, { error: "unavailable" }]);
  });
});

describe("POST /profile/thesis", () => {
  it("saves a thesis the command's check accepts, trimmed", async () => {
    const res = await post("/profile/thesis", { text: `  ${GOOD} `, atomIds: [LATENCY] });
    expect([res.status, JSON.parse(res.body)]).toEqual([200, { status: "saved", version: 2 }]);
    expect(saved).toEqual([{ text: GOOD, atomIds: [LATENCY] }]);
  });

  it("refuses a number or name the cited lines don't back, by kind only, never the word", async () => {
    const number = await post("/profile/thesis", {
      text: "Backend engineer at Initech who cut payment latency by 95%.",
      atomIds: [LATENCY],
    });
    const name = await post("/profile/thesis", {
      text: "Backend engineer at Globex who mentored engineers.",
      atomIds: [MENTOR],
    });
    expect([JSON.parse(number.body), JSON.parse(name.body)]).toEqual([
      { error: "invalid:unbacked_number" },
      { error: "invalid:unbacked_name" },
    ]);
    expect(number.body.includes("95")).toBe(false);
    expect(name.body.includes("Globex")).toBe(false);
    expect(saved).toEqual([]);
  });

  it("refuses no cited line, a line that isn't Paul's, and two sentences", async () => {
    const answers = [];
    for (const body of [
      { text: "Backend engineer at Initech.", atomIds: [] },
      { text: "Backend engineer at Initech.", atomIds: [OTHER] },
      { text: "Backend engineer at Initech. Mentored four new engineers.", atomIds: [MENTOR] },
    ]) {
      answers.push(JSON.parse((await post("/profile/thesis", body)).body));
    }
    expect(answers).toEqual([
      { error: "invalid:no_citation" },
      // An unknown line cites nothing either.
      { error: "invalid:no_citation,unknown_atom" },
      { error: "invalid:not_one_sentence" },
    ]);
    expect(saved).toEqual([]);
  });

  it("refuses an empty or too long thesis, or one with a line break, before any check", async () => {
    const answers = [];
    for (const text of [" ", "x".repeat(201), "Backend engineer\nat Initech."]) {
      answers.push(JSON.parse((await post("/profile/thesis", { text, atomIds: [LATENCY] })).body));
    }
    expect(answers).toEqual(answers.map(() => ({ error: "bad_shape" })));
    expect(saved).toEqual([]);
  });

  it("says the resume changed when a cited line isn't in the current one any more", async () => {
    notCurrent = true;
    const res = await post("/profile/thesis", { text: GOOD, atomIds: [LATENCY] });
    expect([res.status, JSON.parse(res.body)]).toEqual([409, { error: "resume_changed" }]);
  });

  it("says there is no resume yet before checking anything", async () => {
    profile = null;
    const res = await post("/profile/thesis", { text: GOOD, atomIds: [LATENCY] });
    expect([res.status, JSON.parse(res.body)]).toEqual([409, { error: "no_resume" }]);
  });
});

describe("POST /profile/thesis/draft (NS-195)", () => {
  it("refuses without a session with 401, asking the model nothing", async () => {
    expect([(await post("/profile/thesis/draft", {}, false)).status, draftCalls]).toEqual([401, 0]);
  });

  it("gives only the drafts the save check takes, with their lines and how many it dropped", async () => {
    drafted = async () => ({
      kind: "drafted",
      theses: [
        { text: GOOD, atomIds: [LATENCY] },
        // A number the cited line doesn't hold: the save would refuse it, so it never shows.
        { text: "Backend engineer who cut payment latency by 95%.", atomIds: [LATENCY] },
      ],
      dropped: 1,
      record: RECORD,
    });
    const res = await post("/profile/thesis/draft", {});
    expect([res.status, JSON.parse(res.body)]).toEqual([
      200,
      { status: "drafted", theses: [{ text: GOOD, atomIds: [LATENCY] }], dropped: 2 },
    ]);
  });

  it("drops a draft holding an invisible character, and the same draft twice", async () => {
    drafted = async () => ({
      kind: "drafted",
      theses: [
        {
          text: "Backend engineer at Init\u200Bech who cut payment latency by 80%.",
          atomIds: [LATENCY],
        },
        { text: GOOD, atomIds: [LATENCY] },
        { text: GOOD, atomIds: [LATENCY] },
      ],
      dropped: 0,
      record: RECORD,
    });
    expect(JSON.parse((await post("/profile/thesis/draft", {})).body)).toEqual({
      status: "drafted",
      theses: [{ text: GOOD, atomIds: [LATENCY] }],
      dropped: 2,
    });
  });

  it("saves nothing when it drafts", async () => {
    drafted = async () => ({
      kind: "drafted",
      theses: [{ text: GOOD, atomIds: [LATENCY] }],
      dropped: 0,
      record: RECORD,
    });
    await post("/profile/thesis/draft", {});
    expect(saved).toEqual([]);
  });

  it("asks nothing when there are no resume lines to cite", async () => {
    profile = { ...PROFILE, atoms: [] };
    const res = await post("/profile/thesis/draft", {});
    expect([res.status, JSON.parse(res.body), draftCalls]).toEqual([200, { status: "none" }, 0]);
  });

  it("says the drafting failed when the model refused or answered badly", async () => {
    drafted = async () => ({ kind: "failed", reason: "invalid_output", record: RECORD });
    expect(JSON.parse((await post("/profile/thesis/draft", {})).body)).toEqual({
      status: "failed",
    });
  });

  it("answers 503 paused when the switch, breaker or spend cap holds the call back", async () => {
    drafted = async () => {
      throw new HeldBack("kill_switch", "agent:positioning-thesis");
    };
    const res = await post("/profile/thesis/draft", {});
    expect([res.status, JSON.parse(res.body).error]).toEqual([503, "paused"]);
  });

  it("answers 503 unavailable for any other failure, never its text", async () => {
    drafted = async () => {
      throw new Error("database down: Initech");
    };
    const res = await post("/profile/thesis/draft", {});
    expect([res.status, res.body.includes("Initech")]).toEqual([503, false]);
  });

  it("runs one draft at a time: a second press while one runs gets 409 busy", async () => {
    let finish: () => void = () => {};
    drafted = () =>
      new Promise((done) => {
        finish = () => done({ kind: "drafted", theses: [], dropped: 0, record: RECORD });
      });
    const first = post("/profile/thesis/draft", {});
    // Wait until the first press has reached the model before pressing again.
    while (draftCalls === 0) await new Promise((r) => setImmediate(r));
    const second = await post("/profile/thesis/draft", {});
    finish();
    expect([second.status, JSON.parse(second.body).error, (await first).status]).toEqual([
      409,
      "busy",
      200,
    ]);
  });
});
