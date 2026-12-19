import { createServer, type Server } from "node:http";
import type { ForgetScope, KnownPerson, NetworkPersonInput } from "@northstar/db";
import type { ApplicationStatus } from "@northstar/domain";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { ApiConfig } from "./config.js";
import { networkEndpoints, networkReads, type PeopleFound } from "./network.js";
import { createApi } from "./server.js";
import { createSessions } from "./sessions.js";
import { portOf, type Sent, send } from "./test/http.js";

// "People you know" (NS-531) over a real http server, with the database faked. Invented people at
// invented companies only (the repo is public).
const HASH = "62af8704764faf8ea82fc61ce9c4c3908b6cb97d463a634e9e587d7c885db0ef"; // sha256("test-key")
const WEB = "http://northstar.localhost:3100";
const JOB = "11111111-1111-4111-8111-111111111111";
const OTHER_JOB = "22222222-2222-4222-8222-222222222222";
const ADA = "33333333-3333-4333-8333-333333333333";

const LINKEDIN = [
  "Notes:",
  '"Some email addresses are missing."',
  "",
  "First Name,Last Name,URL,Email Address,Company,Position,Connected On",
  "Ada,Quill,https://www.linkedin.com/in/ada,ada@initech.example,Initech,Staff Engineer,15 Mar 2021",
].join("\n");

const ada: KnownPerson = {
  id: ADA,
  firstName: "Ada",
  lastName: "Quill",
  company: "Initech",
  title: "Staff Engineer",
  connectedOn: "2021-03-15",
  kind: "linkedin",
};

let server: Server;
let cookie: string;
let saves: { kind: string; sha256: string; skipped: number; people: NetworkPersonInput[] }[];
let forgets: ForgetScope[];
let failing: boolean;
let asked: { jobId: string; companyKey: string | null }[];
let applications: {
  applicationId: string;
  jobId: string;
  company: string | null;
  status: ApplicationStatus;
}[];

beforeEach(async () => {
  saves = [];
  forgets = [];
  failing = false;
  asked = [];
  applications = [];
  const sessions = createSessions(() => 0);
  cookie = `ns_session=${sessions.open().token}`;
  server = createServer();
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  const config: ApiConfig = { signinKeySha256: HASH, port: portOf(server), webOrigin: WEB };
  const peopleAt = async (jobId: string, companyKey: string | null): Promise<PeopleFound> => {
    if (failing) throw new Error("db down");
    asked.push({ jobId, companyKey });
    return companyKey === "initech" ? { people: [ada], total: 1 } : { people: [], total: 0 };
  };
  server.on(
    "request",
    createApi({
      config,
      sessions,
      extra: networkEndpoints({
        lists: async () => [{ kind: "linkedin", people: 1, skipped: 0, importedAt: new Date(0) }],
        save: async (input) => {
          if (failing) throw new Error("db down");
          saves.push(input);
          return { status: "imported", people: input.people.length };
        },
        forget: async (what) => {
          forgets.push(what);
          return 1;
        },
        ...networkReads({
          jobCompany: async (jobId) =>
            jobId === JOB
              ? { found: true, company: "Initech, Inc." }
              : { found: false, company: null },
          peopleAtJob: peopleAt,
          peopleAtCompanies: async (keys) =>
            keys.includes("initech") ? { people: [ada], total: 1 } : { people: [], total: 0 },
          employers: async () => ["Initech LLC", "Hooli"],
          applications: async () => applications,
        }),
      }),
    }),
  );
});

afterEach(async () => {
  await new Promise<void>((done) => server.close(() => done()));
});

const post = (path: string, body: unknown, withCookie = true): Promise<Sent> =>
  send(server, {
    method: "POST",
    path,
    headers: { "content-type": "application/json", origin: WEB, ...(withCookie ? { cookie } : {}) },
    body: JSON.stringify(body),
  });
const get = (path: string, withCookie = true): Promise<Sent> =>
  send(server, { method: "GET", path, headers: withCookie ? { cookie } : {} });

describe("POST /network/import (NS-531)", () => {
  it("refuses without a session, and stores nothing", async () => {
    const res = await post(
      "/network/import",
      { fileName: "Connections.csv", text: LINKEDIN },
      false,
    );
    expect([res.status, saves.length]).toEqual([401, 0]);
  });

  it("stores a LinkedIn export's people without their profile link or email address", async () => {
    const res = await post("/network/import", { fileName: "Connections.csv", text: LINKEDIN });
    const stored = JSON.stringify(saves);
    expect([
      res.status,
      JSON.parse(res.body).outcome,
      saves[0]?.kind,
      stored.includes("linkedin.com/in"),
      stored.includes("ada@"),
    ]).toEqual([200, "imported", "linkedin", false, false]);
  });

  it("stores nothing for a file with a bad row, and names it without its value", async () => {
    const text = `${LINKEDIN}\nZed,Ray,u,,Initech,Lead,Smarch 32 2021`;
    const res = await post("/network/import", { fileName: "Connections.csv", text });
    expect([JSON.parse(res.body), res.body.includes("Smarch"), saves.length]).toEqual([
      {
        outcome: "refused",
        kind: null,
        people: 0,
        skipped: 0,
        problems: [{ line: 6, code: "bad_date", column: "connected_on" }],
        moreProblems: 0,
      },
      false,
      0,
    ]);
  });

  it("refuses a file that isn't a CSV by its name", async () => {
    const res = await post("/network/import", { fileName: "Connections.xlsx", text: LINKEDIN });
    expect([res.status, JSON.parse(res.body)]).toEqual([400, { error: "file_type" }]);
  });

  it("answers unavailable when the list can't be saved", async () => {
    failing = true;
    const res = await post("/network/import", { fileName: "Connections.csv", text: LINKEDIN });
    expect([res.status, JSON.parse(res.body)]).toEqual([503, { error: "unavailable" }]);
  });
});

describe("GET /network/job (NS-531)", () => {
  it("finds people at the job's company by its key, and says Paul worked there too", async () => {
    const res = await get(`/network/job?id=${JOB}`);
    expect([JSON.parse(res.body), asked]).toEqual([
      { people: [ada], total: 1, workedThere: true },
      [{ jobId: JOB, companyKey: "initech" }],
    ]);
  });

  it("answers not found for a job that isn't Paul's", async () => {
    const res = await get(`/network/job?id=${OTHER_JOB}`);
    expect(res.status).toBe(404);
  });

  it("refuses without a session", async () => {
    expect((await get(`/network/job?id=${JOB}`, false)).status).toBe(401);
  });
});

describe("GET /network (NS-531)", () => {
  it("lists people at companies with open applications, once per company, and former colleagues", async () => {
    applications = [
      { applicationId: "app-3", jobId: JOB, company: "Initech", status: "queued" },
      { applicationId: "app-4", jobId: OTHER_JOB, company: "INITECH INC", status: "submitted" },
      { applicationId: "app-5", jobId: OTHER_JOB, company: "Globex", status: "rejected" },
      { applicationId: "app-6", jobId: OTHER_JOB, company: "Hooli", status: "scored" },
    ];
    const res = await get("/network");
    const body = JSON.parse(res.body);
    expect([body.atApplications, body.former, asked]).toEqual([
      [{ company: "Initech", jobId: JOB, people: [ada], total: 1 }],
      { people: [ada], total: 1 },
      [{ jobId: JOB, companyKey: "initech" }],
    ]);
  });

  it("answers unavailable when it can't be read, never an empty list", async () => {
    failing = true;
    applications = [{ applicationId: "app-8", jobId: JOB, company: "Initech", status: "queued" }];
    const res = await get("/network");
    expect([res.status, JSON.parse(res.body)]).toEqual([503, { error: "unavailable" }]);
  });
});

describe("GET /network/queue (NS-570)", () => {
  const A1 = "44444444-4444-4444-8444-444444444441";
  const A2 = "44444444-4444-4444-8444-444444444442";
  const A3 = "44444444-4444-4444-8444-444444444443";
  const A4 = "44444444-4444-4444-8444-444444444444";

  it("counts the people Paul knows at each open application's company, asking once per company", async () => {
    applications = [
      { applicationId: A1, jobId: JOB, company: "Initech", status: "queued" },
      { applicationId: A2, jobId: OTHER_JOB, company: "INITECH INC", status: "awaiting_approval" },
      { applicationId: A3, jobId: OTHER_JOB, company: "Globex", status: "queued" },
      { applicationId: A4, jobId: OTHER_JOB, company: "Initech", status: "rejected" },
    ];
    const res = await get("/network/queue");
    expect([res.status, JSON.parse(res.body), asked]).toEqual([
      200,
      {
        warm: [
          { applicationId: A1, people: 1 },
          { applicationId: A2, people: 1 },
        ],
      },
      [
        { jobId: JOB, companyKey: "initech" },
        { jobId: OTHER_JOB, companyKey: "globex" },
      ],
    ]);
  });

  it("counts only rows the Queue view shows, so sent ones never crowd a queued row out", async () => {
    // 31 companies with sent applications, then one queued and one only scored.
    applications = [
      ...Array.from({ length: 31 }, (_, i) => ({
        applicationId: `sent-${i}`,
        jobId: OTHER_JOB,
        company: `Sent Company ${i}`,
        status: "submitted" as const,
      })),
      { applicationId: A1, jobId: JOB, company: "Initech", status: "queued" },
      { applicationId: A3, jobId: OTHER_JOB, company: "Initech", status: "scored" },
    ];
    const res = await get("/network/queue");
    expect([JSON.parse(res.body), asked]).toEqual([
      { warm: [{ applicationId: A1, people: 1 }] },
      [{ jobId: JOB, companyKey: "initech" }],
    ]);
  });

  it("answers ids and counts only, never a name", async () => {
    applications = [{ applicationId: A1, jobId: JOB, company: "Initech", status: "queued" }];
    const res = await get("/network/queue");
    expect(res.body).not.toContain("Ada");
  });

  it("refuses without a session, and asks nothing", async () => {
    applications = [{ applicationId: A1, jobId: JOB, company: "Initech", status: "queued" }];
    expect([(await get("/network/queue", false)).status, asked]).toEqual([401, []]);
  });

  it("answers unavailable when it can't be read, never an empty list", async () => {
    failing = true;
    applications = [{ applicationId: A1, jobId: JOB, company: "Initech", status: "queued" }];
    const res = await get("/network/queue");
    expect([res.status, JSON.parse(res.body)]).toEqual([503, { error: "unavailable" }]);
  });
});

describe("POST /network/forget (NS-531)", () => {
  it("forgets one person, one list or everyone, as asked", async () => {
    await post("/network/forget", { scope: "one", id: ADA });
    await post("/network/forget", { scope: "list", kind: "contacts" });
    await post("/network/forget", { scope: "all" });
    expect(forgets).toEqual([
      { scope: "one", contactId: ADA },
      { scope: "list", kind: "contacts" },
      { scope: "all" },
    ]);
  });

  it("refuses without a session, and forgets nothing", async () => {
    const res = await post("/network/forget", { scope: "all" }, false);
    expect([res.status, forgets]).toEqual([401, []]);
  });
});
