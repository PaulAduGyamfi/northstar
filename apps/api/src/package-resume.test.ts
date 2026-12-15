import { createServer, type Server } from "node:http";
import type { PackageResume } from "@northstar/db";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { ApiConfig } from "./config.js";
import { type PackageResumePorts, packageResumeEndpoints } from "./package-resume.js";
import { createApi } from "./server.js";
import { createSessions } from "./sessions.js";
import { portOf, type Sent, send } from "./test/http.js";

// GET /approvals/resume (NS-318 slice 1) over a real http server, with the store faked.
// Invented ids, skills and requirements only.
const HASH = "62af8704764faf8ea82fc61ce9c4c3908b6cb97d463a634e9e587d7c885db0ef"; // sha256("test-key")
const EXT_HASH = "2f50a0607c1fb6606c98272169b134502f7c188b1e17f3d1579320aa3e3fb6c4";
const WEB = "http://northstar.localhost:3100";
const R1 = "5b2e9c40-1a3d-4f6e-8b72-9c0d1e2f3a41";
const R2 = "5b2e9c40-1a3d-4f6e-8b72-9c0d1e2f3a42";

// A stored version with atom ids, a validation and a score: none may reach the response.
const STORED: PackageResume = {
  pdf: new TextEncoder().encode("%PDF-1.7 synthetic"),
  resume: {
    summary: [{ text: "Builds search tools.", atomIds: ["atom-secret-3"] }],
    sections: [
      {
        roleId: "role-1",
        lines: [
          { text: "Built a search index.", atomIds: ["atom-secret-1"] },
          { text: "Ran the on-call rota.", atomIds: ["atom-secret-2"] },
        ],
      },
    ],
    skills: [
      { name: "TypeScript", atomIds: [], added: false },
      { name: "Postgres", atomIds: ["atom-secret-2"], added: true },
    ],
    notClaimed: ["not claimed: Kubernetes‮ in production (no evidence)"],
    independentWork: {
      version: 1,
      entries: [{ entry: 1, title: "A tool", lines: [{ line: 1, text: "Wrote a small tool." }] }],
    },
    validation: { ok: true },
  },
  importLines: 5,
  sourceLines: {
    "atom-secret-1": "Built a search index for example.com",
    "atom-secret-2": "Ran the on-call rota\u200b for a team of 6",
    "atom-secret-3": "Built search tools",
  },
  roles: { "role-1": { title: "Engineer", employer: "Example Co" } },
  validationOk: true,
  droppedSkills: [],
};

// What the view answers for STORED (NS-413), with a one-page PDF.
const STORED_SECTIONS = [
  {
    kind: "summary",
    title: null,
    employer: null,
    lines: [{ text: "Builds search tools.", from: ["Built search tools"] }],
  },
  {
    kind: "role",
    title: "Engineer",
    employer: "Example Co",
    lines: [
      { text: "Built a search index.", from: ["Built a search index for example.com"] },
      // The hidden character in the stored line is removed, never shown.
      { text: "Ran the on-call rota.", from: ["Ran the on-call rota for a team of 6"] },
    ],
  },
  {
    kind: "work",
    title: "A tool",
    employer: null,
    lines: [{ text: "Wrote a small tool.", from: ["Wrote a small tool."] }],
  },
];
const ALL_CHECKS = { onePage: true, fromYourResume: true, factsUnchanged: true, reworded: false };
const J1 = "7c1d2e3f-4a5b-4c6d-8e7f-8091a2b3c4d5";

let server: Server;
let cookie: string;
let calls: string[];
let stored: PackageResume | null;
let failing: boolean;
let pages: number | null;

beforeEach(async () => {
  calls = [];
  stored = STORED;
  failing = false;
  pages = 1;
  const ports: PackageResumePorts = {
    read: async (requestId) => {
      calls.push(requestId);
      if (failing) throw new Error("database down");
      return requestId === R1 ? stored : null;
    },
    readForJob: async (jobId) => {
      calls.push(jobId);
      if (failing) throw new Error("database down");
      return jobId === J1 ? stored : null;
    },
    pages: async () => pages,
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
      extra: packageResumeEndpoints(ports),
    }),
  );
});

afterEach(async () => {
  await new Promise<void>((done) => server.close(() => done()));
});

const get = (query: string, headers: Record<string, string> = { cookie }): Promise<Sent> =>
  send(server, { method: "GET", path: `/approvals/resume${query}`, headers });

describe("GET /approvals/resume", () => {
  it("answers the PDF, what changed and the requirements not claimed, with no atom id", async () => {
    const res = await get(`?requestId=${R1}`);
    expect([res.status, JSON.parse(res.body), res.body.includes("atom-secret")]).toEqual([
      200,
      {
        pdfBase64: Buffer.from("%PDF-1.7 synthetic").toString("base64"),
        changes: { linesUsed: 2, linesInResume: 5, addedSkills: ["Postgres"], projects: true },
        notClaimed: ["Kubernetes in production"],
        sections: STORED_SECTIONS,
        checks: ALL_CHECKS,
      },
      false,
    ]);
  });

  it("answers no changes for a stored version of another shape, and no PDF when the file is missing", async () => {
    stored = {
      pdf: null,
      resume: { lines: "unexpected" },
      importLines: 3,
      sourceLines: {},
      roles: {},
      validationOk: true,
      droppedSkills: [],
    };
    const res = await get(`?requestId=${R1}`);
    expect(JSON.parse(res.body)).toEqual({
      pdfBase64: null,
      changes: null,
      notClaimed: [],
      sections: [],
      checks: { onePage: null, fromYourResume: false, factsUnchanged: false, reworded: false },
    });
  });

  it("answers 404 for a request that names no package of Paul's", async () => {
    const res = await get(`?requestId=${R2}`);
    expect([res.status, JSON.parse(res.body)]).toEqual([404, { error: "not_found" }]);
  });

  it("answers 503 when the store can't be read, never not found", async () => {
    failing = true;
    const res = await get(`?requestId=${R1}`);
    expect([res.status, JSON.parse(res.body)]).toEqual([503, { error: "unavailable" }]);
  });

  it("refuses a malformed id before reading anything", async () => {
    const res = await get("?requestId=not-a-uuid");
    expect([res.status, calls]).toEqual([400, []]);
  });

  it("refuses no session and the extension token with 401, reading nothing", async () => {
    expect([
      (await get(`?requestId=${R1}`, {})).status,
      (await get(`?requestId=${R1}`, { authorization: "Bearer test-extension-token" })).status,
      calls,
    ]).toEqual([401, 401, []]);
  });
});

// Where each line came from and the checks it passed (NS-413).
describe("a resume's sources and checks", () => {
  const checks = async () => JSON.parse((await get(`?requestId=${R1}`)).body).checks;

  it("shows no one-page check when the PDF runs to two pages, and none when it couldn't be counted", async () => {
    pages = 2;
    const two = await checks();
    pages = null;
    expect([two.onePage, (await checks()).onePage]).toEqual([false, null]);
  });

  it("claims no line comes from the resume when the version failed its own check when saved", async () => {
    stored = { ...STORED, validationOk: false };
    expect(await checks()).toEqual({
      onePage: true,
      fromYourResume: false,
      factsUnchanged: false,
      reworded: false,
    });
  });

  it("claims no line comes from the resume when a cited line isn't in the import", async () => {
    const { "atom-secret-2": _, ...rest } = STORED.sourceLines;
    stored = { ...STORED, sourceLines: rest };
    expect((await checks()).fromYourResume).toBe(false);
  });

  it("claims nothing about employers and dates when a section names a role not in the import", async () => {
    stored = { ...STORED, roles: {} };
    expect((await checks()).factsUnchanged).toBe(false);
  });

  it("says Claude reworded the lines when the version was reworded from the plain one", async () => {
    stored = { ...STORED, resume: { ...STORED.resume, rewordedFrom: "a".repeat(64) } };
    expect(await checks()).toEqual({ ...ALL_CHECKS, reworded: true });
  });
});

describe("GET /jobs/resume", () => {
  const getJob = (query: string, headers: Record<string, string> = { cookie }): Promise<Sent> =>
    send(server, { method: "GET", path: `/jobs/resume${query}`, headers });

  it("answers the job's resume with its sources and checks, with no atom id", async () => {
    const res = await getJob(`?jobId=${J1}`);
    const body = JSON.parse(res.body);
    expect([res.status, body.sections, body.checks, res.body.includes("atom-secret")]).toEqual([
      200,
      STORED_SECTIONS,
      ALL_CHECKS,
      false,
    ]);
  });

  it("answers 404 for a job with no resume to send and 503 when the store can't be read", async () => {
    const missing = await getJob("?jobId=7c1d2e3f-4a5b-4c6d-8e7f-8091a2b3c4d6");
    failing = true;
    const down = await getJob(`?jobId=${J1}`);
    expect([missing.status, down.status]).toEqual([404, 503]);
  });

  it("refuses no session, reading nothing", async () => {
    expect([(await getJob(`?jobId=${J1}`, {})).status, calls]).toEqual([401, []]);
  });
});

it("labels an unchanged DOCX without trying to count PDF pages", async () => {
  const pdf = new Uint8Array([80, 75, 3, 4]);
  stored = { ...STORED, pdf, resume: { ...STORED.resume, layout: "original" } };
  const res = await get(`?requestId=${R1}`);
  expect(JSON.parse(res.body)).toMatchObject({
    layout: "original",
    sections: [
      {
        kind: "role",
        lines: [
          { text: "Built a search index for example.com" },
          { text: "Ran the on-call rota for a team of 6" },
        ],
      },
    ],
    format: "docx",
    pdfBase64: Buffer.from(pdf).toString("base64"),
    checks: { onePage: null },
  });
});
