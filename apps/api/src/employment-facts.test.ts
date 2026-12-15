import { createServer, type Server } from "node:http";
import type { OfficialPosition } from "@northstar/db";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { ApiConfig } from "./config.js";
import { type EmploymentFactsPorts, employmentFactsEndpoints } from "./employment-facts.js";
import { createApi } from "./server.js";
import { createSessions } from "./sessions.js";
import { portOf, type Sent, send } from "./test/http.js";

// The official employment record in the app (NS-324 slice 2b) over a real http server, with the
// database faked. Invented employers only.
const HASH = "62af8704764faf8ea82fc61ce9c4c3908b6cb97d463a634e9e587d7c885db0ef"; // sha256("test-key")
const EXT_HASH = "2f50a0607c1fb6606c98272169b134502f7c188b1e17f3d1579320aa3e3fb6c4";
const WEB = "http://northstar.localhost:3100";

const NOW_JOB = { employer: "Initech", title: "Senior Engineer", start: "2021-03-01", end: null };
const OLD_JOB = { employer: "Globex, Inc.", title: "Engineer", start: "2018-06", end: "2021-02" };
const STORED: OfficialPosition[] = [
  {
    employer: "Initech",
    title: "Senior Engineer",
    startDate: "2021-03-01",
    endDate: null,
    current: true,
  },
  {
    employer: "Globex, Inc.",
    title: "Engineer",
    startDate: "2018-06",
    endDate: "2021-02",
    current: false,
  },
];

let server: Server;
let cookie: string;
let saved: OfficialPosition[][];
let stored: OfficialPosition[];
let failWrites: boolean;
let failReads: boolean;

beforeEach(async () => {
  saved = [];
  stored = STORED;
  failWrites = false;
  failReads = false;
  const ports: EmploymentFactsPorts = {
    resumeRoles: async () => [
      {
        employer: "Initech",
        title: "Engineer",
        startMonth: "2022-02",
        endMonth: null,
        current: true,
      },
      { employer: "Globex", title: "Clerk", startMonth: null, endMonth: null, current: false },
    ],
    facts: async () => {
      if (failReads) throw new Error("database down: Initech");
      return stored;
    },
    setFacts: async (positions) => {
      if (failWrites) throw new Error("database down: Initech");
      saved.push(positions);
      return { status: "set", positions: positions.length };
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
      extra: employmentFactsEndpoints(ports),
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
      (await get("/profile/facts", false)).status,
      (await post("/profile/facts", { positions: [NOW_JOB] }, false)).status,
    ]).toEqual([401, 401]);
    expect(saved).toEqual([]);
  });
});

describe("GET /profile/facts", () => {
  it("offers editable resume roles without saving them or guessing missing dates", async () => {
    stored = [];
    expect(JSON.parse((await get("/profile/facts")).body)).toEqual({
      positions: [],
      resumeDraft: [
        { employer: "Initech", title: "Engineer", start: "2022-02", end: null },
        { employer: "Globex", title: "Clerk", start: "", end: "" },
      ],
    });
    expect(saved).toEqual([]);
  });

  it("gives each stored position, a current one with no end", async () => {
    const res = await get("/profile/facts");
    expect([res.status, JSON.parse(res.body)]).toEqual([200, { positions: [NOW_JOB, OLD_JOB] }]);
  });

  it("serves a stored record with a name longer than the page allows, so it stays editable", async () => {
    stored = [{ ...(STORED[1] as OfficialPosition), employer: "G".repeat(300) }];
    const res = await get("/profile/facts");
    expect([res.status, JSON.parse(res.body).positions[0].employer.length]).toEqual([200, 300]);
  });

  it("answers 503 unavailable when the database can't be read, never its text", async () => {
    failReads = true;
    const res = await get("/profile/facts");
    expect([res.status, JSON.parse(res.body)]).toEqual([503, { error: "unavailable" }]);
  });
});

describe("POST /profile/facts", () => {
  it("stores the record the command's parser reads back, in order", async () => {
    const res = await post("/profile/facts", { positions: [NOW_JOB, OLD_JOB] });
    expect([res.status, JSON.parse(res.body)]).toEqual([200, { status: "set", positions: 2 }]);
    expect(saved).toEqual([STORED]);
  });

  it("trims each field the way the command reads a file", async () => {
    await post("/profile/facts", { positions: [{ ...OLD_JOB, employer: "  Globex, Inc. " }] });
    expect(saved).toEqual([[STORED[1]]]);
  });

  it("refuses what the command's parser refuses, naming the position by its place only", async () => {
    const cases = [
      { ...OLD_JOB, end: "2017-01" },
      { ...OLD_JOB, employer: " " },
      { ...OLD_JOB, title: "" },
      { ...OLD_JOB, start: "2018-13" },
    ];
    const answers = [];
    for (const bad of cases) {
      const res = await post("/profile/facts", { positions: [NOW_JOB, bad] });
      answers.push([res.status, JSON.parse(res.body)]);
    }
    expect(answers).toEqual(cases.map(() => [400, { error: "invalid_position:2" }]));
    expect(saved).toEqual([]);
  });

  it("refuses a |, a line break or a leading # before formatting anything", async () => {
    const cases = [
      { ...OLD_JOB, employer: "Globex | Boss" },
      { ...OLD_JOB, title: "Engineer\nUmbrella | CEO | 2010-01 | present" },
      { ...OLD_JOB, employer: "# Globex" },
      { ...OLD_JOB, employer: "Globex\rUmbrella" },
      { ...OLD_JOB, title: "Engineer\u2028Boss" },
    ];
    const answers = [];
    for (const bad of cases) {
      answers.push(JSON.parse((await post("/profile/facts", { positions: [bad, NOW_JOB] })).body));
    }
    expect(answers).toEqual(cases.map(() => ({ error: "invalid_position:1" })));
    expect(saved).toEqual([]);
  });

  it("refuses an empty record, which the command never stores", async () => {
    expect((await post("/profile/facts", { positions: [] })).status).toBe(400);
    expect(saved).toEqual([]);
  });

  it("saves the largest record it allows", async () => {
    const big = {
      employer: "é".repeat(200),
      title: "é".repeat(200),
      start: "2010-01-01",
      end: "2011-01-01",
    };
    const res = await post("/profile/facts", { positions: Array(50).fill(big) });
    expect([res.status, saved[0]?.length]).toEqual([200, 50]);
  });

  it("answers 503 unavailable when the database can't be written, never its text", async () => {
    failWrites = true;
    const res = await post("/profile/facts", { positions: [NOW_JOB] });
    expect([res.status, JSON.parse(res.body)]).toEqual([503, { error: "unavailable" }]);
  });
});
