import { createServer, type Server } from "node:http";
import type { ProfileFinding, ProfileScanOutcome, ProfileScanSource } from "@northstar/domain";
import type { ProfileSiteRead } from "@northstar/sources";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { ApiConfig } from "./config.js";
import type { GitHubProfileRead } from "./github-profile-read.js";
import { profileScanEndpoints } from "./profile-scan.js";
import { createApi } from "./server.js";
import { createSessions } from "./sessions.js";
import { portOf, type Sent, send } from "./test/http.js";

// Profile scan endpoints (NS-530 slice 6a) over a real http server, with the reader and the store
// faked. Invented account and repos only.
const HASH = "62af8704764faf8ea82fc61ce9c4c3908b6cb97d463a634e9e587d7c885db0ef"; // sha256("test-key")
const EXT_HASH = "2f50a0607c1fb6606c98272169b134502f7c188b1e17f3d1579320aa3e3fb6c4";
const WEB = "http://northstar.localhost:3100";

type Saved = { source: ProfileScanSource; outcome: ProfileScanOutcome; findings: ProfileFinding[] };

let server: Server;
let cookie: string;
let answer: GitHubProfileRead;
let siteAnswer: ProfileSiteRead;
let asked: string[];
let saved: Saved[];
let failSave: boolean;

const PROFILE_OK: GitHubProfileRead = {
  ok: true,
  profile: { login: "coder-example", bio: null, blog: null, hasProfileReadme: false },
  repos: [
    {
      name: "ledger-tools",
      description: "A secret description the answer never shows.",
      hasLicense: false,
      topics: ["ledger"],
      homepage: null,
      pushedAt: "2026-11-01T00:00:00Z",
      fork: false,
      archived: false,
    },
  ],
};

beforeEach(async () => {
  answer = PROFILE_OK;
  siteAnswer = {
    ok: true,
    url: "https://alex.example.com/",
    html: "<title>Alex Example</title><p>A secret paragraph the answer never shows.</p>",
  };
  asked = [];
  saved = [];
  failSave = false;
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
      extra: profileScanEndpoints({
        readGitHub: async (username) => {
          asked.push(username);
          return answer;
        },
        readSite: async (url) => {
          asked.push(url);
          return siteAnswer;
        },
        save: async (scan) => {
          if (failSave) throw new Error("connection refused (secret detail)");
          saved.push(scan);
        },
        now: () => new Date("2026-12-18T00:00:00Z"),
      }),
    }),
  );
});

afterEach(async () => {
  await new Promise<void>((done) => server.close(() => done()));
});

const scan = (body: unknown, headers: Record<string, string> = { cookie }): Promise<Sent> =>
  send(server, {
    method: "POST",
    path: "/profile/scan/github",
    headers: { "content-type": "application/json", origin: WEB, ...headers },
    body: JSON.stringify(body),
  });

describe("POST /profile/scan/github", () => {
  it("refuses no session and the extension token with 401, reading nothing", async () => {
    const statuses = [
      (await scan({ username: "coder-example" }, {})).status,
      (await scan({ username: "coder-example" }, { authorization: "Bearer test-extension-token" }))
        .status,
    ];
    expect(statuses).toEqual([401, 401]);
    expect(asked).toEqual([]);
  });

  it("audits the read, stores the scan and answers codes and repo names only", async () => {
    const res = await scan({ username: "coder-example" });
    expect([res.status, JSON.parse(res.body)]).toEqual([
      200,
      {
        outcome: "ok",
        findings: [
          { code: "github_no_profile_readme", subject: null, profile: null },
          { code: "github_no_bio", subject: null, profile: null },
          { code: "github_repo_no_license", subject: "ledger-tools", profile: null },
          { code: "github_no_demo_links", subject: null, profile: null },
        ],
      },
    ]);
    expect(saved.map((s) => [s.source, s.outcome, s.findings.length])).toEqual([
      ["github", "ok", 4],
    ]);
    expect(res.body).not.toContain("secret description");
  });

  it("stores and answers a refused read's outcome with no findings", async () => {
    answer = { ok: false, reason: "rate_limit" };
    const res = await scan({ username: "coder-example" });
    expect([res.status, JSON.parse(res.body)]).toEqual([
      200,
      { outcome: "rate_limit", findings: [] },
    ]);
    expect(saved).toEqual([{ source: "github", outcome: "rate_limit", findings: [] }]);
  });

  it("stores and answers an invalid username's outcome", async () => {
    answer = { ok: false, reason: "invalid" };
    const res = await scan({ username: "not a name" });
    expect([res.status, JSON.parse(res.body)]).toEqual([200, { outcome: "invalid", findings: [] }]);
    expect(saved).toEqual([{ source: "github", outcome: "invalid", findings: [] }]);
  });

  it("answers 503 without the store's error when the scan can't be stored", async () => {
    failSave = true;
    const res = await scan({ username: "coder-example" });
    expect(res.status).toBe(503);
    expect(res.body).not.toContain("secret detail");
  });
});

const scanSite = (body: unknown, headers: Record<string, string> = { cookie }): Promise<Sent> =>
  send(server, {
    method: "POST",
    path: "/profile/scan/site",
    headers: { "content-type": "application/json", origin: WEB, ...headers },
    body: JSON.stringify(body),
  });

describe("POST /profile/scan/site", () => {
  it("refuses no session with 401, reading nothing", async () => {
    expect((await scanSite({ url: "https://alex.example.com/" }, {})).status).toBe(401);
    expect(asked).toEqual([]);
  });

  it("audits the page, stores the scan and answers codes only, never the page", async () => {
    const res = await scanSite({ url: "https://alex.example.com/" });
    const body = JSON.parse(res.body);
    expect([res.status, body.outcome]).toEqual([200, "ok"]);
    expect(body.findings.map((f: { code: string }) => f.code)).toEqual([
      "site_no_description",
      "site_no_open_graph",
      "site_no_person_schema",
      "site_no_resume_link",
      "site_no_contact",
    ]);
    expect(saved.map((s) => [s.source, s.outcome, s.findings.length])).toEqual([["site", "ok", 5]]);
    expect(res.body).not.toContain("secret paragraph");
  });

  it("stores an http address as one site_not_https finding", async () => {
    siteAnswer = { ok: false, reason: "not_https" };
    const res = await scanSite({ url: "http://alex.example.com/" });
    const finding = { source: "site", code: "site_not_https", subject: null, profile: null };
    expect([res.status, JSON.parse(res.body)]).toEqual([
      200,
      { outcome: "ok", findings: [{ code: "site_not_https", subject: null, profile: null }] },
    ]);
    expect(saved).toEqual([{ source: "site", outcome: "ok", findings: [finding] }]);
  });

  it("stores and answers a refused read's outcome with no findings", async () => {
    siteAnswer = { ok: false, reason: "robots_disallow" };
    const res = await scanSite({ url: "https://alex.example.com/" });
    expect([res.status, JSON.parse(res.body)]).toEqual([
      200,
      { outcome: "robots_disallow", findings: [] },
    ]);
    expect(saved).toEqual([{ source: "site", outcome: "robots_disallow", findings: [] }]);
  });
});
