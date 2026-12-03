import { createServer, type Server } from "node:http";
import type { IndependentWorkInput, OfficialPosition } from "@northstar/db";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { ApiConfig } from "./config.js";
import { type IndependentWorkPorts, independentWorkEndpoints } from "./independent-work.js";
import { createApi } from "./server.js";
import { createSessions } from "./sessions.js";
import { portOf, type Sent, send } from "./test/http.js";

// Independent work in the app (NS-324 slice 2a) over a real http server, with the database faked.
// Invented entries and employers only.
const HASH = "62af8704764faf8ea82fc61ce9c4c3908b6cb97d463a634e9e587d7c885db0ef"; // sha256("test-key")
const EXT_HASH = "2f50a0607c1fb6606c98272169b134502f7c188b1e17f3d1579320aa3e3fb6c4";
const WEB = "http://northstar.localhost:3100";

const ENTRY: IndependentWorkInput = {
  title: "Open-source scheduler",
  start: "2026-02",
  end: null,
  link: "https://example.com/scheduler",
  lines: ["Wrote the retry queue", "Cut p99 latency from 900 ms to 120 ms"],
};

const COURSE: IndependentWorkInput = {
  title: "Distributed systems course",
  start: "2025-10",
  end: "2026-01",
  link: null,
  lines: ["Passed with 92%"],
};

const FACTS: OfficialPosition[] = [
  {
    employer: "Initech",
    title: "Engineer",
    startDate: "2021-03-01",
    endDate: "2025-09-30",
    current: false,
  },
];

let server: Server;
let cookie: string;
let saved: IndependentWorkInput[][];
let stored: IndependentWorkInput[] | null;
let failWrites: boolean;
let failReads: boolean;

beforeEach(async () => {
  saved = [];
  stored = [ENTRY];
  failWrites = false;
  failReads = false;
  const ports: IndependentWorkPorts = {
    work: async () => {
      if (failReads) throw new Error("database down: Open-source scheduler");
      return stored === null ? null : { version: 2, createdAt: new Date(0), entries: stored };
    },
    setWork: async (entries) => {
      if (failWrites) throw new Error("database down: Open-source scheduler");
      saved.push(entries);
      const lines = entries.reduce((n, e) => n + e.lines.length, 0);
      return { status: "set", version: 3, entries: entries.length, lines };
    },
    facts: async () => FACTS,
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
      extra: independentWorkEndpoints(ports),
    }),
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
      (await get("/profile/work", false)).status,
      (await post("/profile/work", { entries: [ENTRY] }, false)).status,
    ]).toEqual([401, 401]);
    expect(saved).toEqual([]);
  });
});

describe("GET /profile/work", () => {
  it("gives the stored entries and the 20-second answer from the official record", async () => {
    const res = await get("/profile/work");
    expect(res.status).toBe(200);
    expect(JSON.parse(res.body)).toEqual({
      entries: [ENTRY],
      answer:
        "Since leaving Initech in September 2025, I've been working on Open-source scheduler. For example: Wrote the retry queue.",
      answerTooLong: false,
    });
  });

  it("gives no entries and no answer before anything is stored", async () => {
    stored = null;
    expect(JSON.parse((await get("/profile/work")).body)).toEqual({
      entries: [],
      answer: null,
      answerTooLong: false,
    });
  });

  it("answers 503 unavailable when the database can't be read, never its text", async () => {
    failReads = true;
    const res = await get("/profile/work");
    expect([res.status, res.body.includes("scheduler")]).toEqual([503, false]);
    expect(JSON.parse(res.body)).toEqual({ error: "unavailable" });
  });
});

describe("POST /profile/work", () => {
  it("stores the list the command's parser reads back, in order", async () => {
    const res = await post("/profile/work", { entries: [ENTRY, COURSE] });
    expect([res.status, JSON.parse(res.body)]).toEqual([200, { status: "set", entries: 2 }]);
    expect(saved).toEqual([[ENTRY, COURSE]]);
  });

  it("trims each field the way the command reads a file", async () => {
    await post("/profile/work", {
      entries: [
        { ...COURSE, title: "  Distributed systems course ", lines: [" Passed with 92% "] },
      ],
    });
    expect(saved).toEqual([[COURSE]]);
  });

  it("refuses what the command's parser refuses, naming the entry by its place only", async () => {
    const cases = [
      { ...COURSE, end: "2025-01" },
      { ...COURSE, lines: [] },
      { ...COURSE, title: "- Distributed systems course" },
      { ...COURSE, link: "http://example.com/course" },
      { ...COURSE, lines: ["Passed‮with 92%"] },
      { ...COURSE, start: "2025-13" },
    ];
    const answers = [];
    for (const bad of cases) {
      const res = await post("/profile/work", { entries: [ENTRY, bad] });
      answers.push([res.status, JSON.parse(res.body)]);
    }
    expect(answers).toEqual(cases.map(() => [400, { error: "invalid_entry:2" }]));
    expect(saved).toEqual([]);
  });

  it("refuses a | in a title or a line break in a line before formatting anything", async () => {
    const a = await post("/profile/work", {
      entries: [{ ...ENTRY, title: "A | 2020-01 | present" }],
    });
    const b = await post("/profile/work", {
      entries: [ENTRY, { ...COURSE, lines: ["one\n- two"] }],
    });
    expect([JSON.parse(a.body), JSON.parse(b.body)]).toEqual([
      { error: "invalid_entry:1" },
      { error: "invalid_entry:2" },
    ]);
    expect(saved).toEqual([]);
  });

  it("keeps a | inside a line, which the file reads verbatim", async () => {
    await post("/profile/work", { entries: [{ ...COURSE, lines: ["Chose Postgres | Redis"] }] });
    expect(saved).toEqual([[{ ...COURSE, lines: ["Chose Postgres | Redis"] }]]);
  });

  it("refuses an empty list and more than ten entries as a bad request", async () => {
    const empty = await post("/profile/work", { entries: [] });
    const many = await post("/profile/work", { entries: Array(11).fill(COURSE) });
    expect([empty.status, many.status]).toEqual([400, 400]);
    expect(saved).toEqual([]);
  });

  it("saves the largest list the file allows", async () => {
    const big = {
      title: "T".repeat(80),
      start: "2025-01",
      end: "2025-12",
      link: `https://example.com/${"p".repeat(200)}`,
      lines: Array(6).fill("é".repeat(200)),
    };
    const res = await post("/profile/work", { entries: Array(10).fill(big) });
    expect(res.status).toBe(200);
    expect(saved[0]?.length).toBe(10);
  });

  it("answers 503 unavailable when the database can't be written, never its text", async () => {
    failWrites = true;
    const res = await post("/profile/work", { entries: [ENTRY] });
    expect([res.status, JSON.parse(res.body)]).toEqual([503, { error: "unavailable" }]);
  });
});
