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
    summary: [{ text: "Builds search tools.", atomIds: ["atom-secret-1"] }],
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
    independentWork: { version: 1, entries: [{ entry: 1, title: "A tool", lines: [] }] },
    validation: { ok: true },
  },
  importLines: 5,
};

let server: Server;
let cookie: string;
let calls: string[];
let stored: PackageResume | null;
let failing: boolean;

beforeEach(async () => {
  calls = [];
  stored = STORED;
  failing = false;
  const ports: PackageResumePorts = {
    read: async (requestId) => {
      calls.push(requestId);
      if (failing) throw new Error("database down");
      return requestId === R1 ? stored : null;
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
      },
      false,
    ]);
  });

  it("answers no changes for a stored version of another shape, and no PDF when the file is missing", async () => {
    stored = { pdf: null, resume: { lines: "unexpected" }, importLines: 3 };
    const res = await get(`?requestId=${R1}`);
    expect(JSON.parse(res.body)).toEqual({ pdfBase64: null, changes: null, notClaimed: [] });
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
