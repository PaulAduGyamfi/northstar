import { createServer, type Server } from "node:http";
import type { ProfileFinding, ProfileScanOutcome, ProfileScanSource } from "@northstar/domain";
import type { Claim, checkEmploymentFacts, ProfileText } from "@northstar/profile";
import type { ProfileSiteRead } from "@northstar/sources";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { ApiConfig } from "./config.js";
import type { GitHubProfileRead } from "./github-profile-read.js";
import {
  keywordJobs,
  type LatestScan,
  MAX_KEYWORD_TEXT,
  profileScanEndpoints,
  profileTexts,
} from "./profile-scan.js";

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
// The official record as the check reads it.
type OfficialRecord = Parameters<typeof checkEmploymentFacts>[0];
let consistency: { official: OfficialRecord; claims: Claim[] };
let failConsistency: boolean;
let failLatest: boolean;
let latest: LatestScan[];
let keywordInput: { jobs: string[][]; profiles: ProfileText[] } | null;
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
  consistency = { official: [], claims: [] };
  failConsistency = false;
  failLatest = false;
  keywordInput = { jobs: [], profiles: [] };
  latest = [];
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
        consistencyInput: async () => {
          asked.push("consistency");
          // Standing in for Postgres being down.
          if (failConsistency) throw new Error("connection refused (secret detail)");
          return consistency;
        },
        keywordInput: async () => {
          asked.push("keywords");
          if (keywordInput === null) throw new Error("connection refused (secret detail)");
          return keywordInput;
        },
        latest: async () => {
          if (failLatest) throw new Error("connection refused (secret detail)");
          return latest;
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

const post = (path: string, body: unknown, headers: Record<string, string> = { cookie }) =>
  send(server, {
    method: "POST",
    path,
    headers: { "content-type": "application/json", origin: WEB, ...headers },
    body: JSON.stringify(body),
  });

// A synthetic export's Profile.csv (invented person) and a short Skills.csv.
const PROFILE_CSV = [
  "First Name,Last Name,Headline,Summary",
  'Alex,Example,"Backend engineer, payments","A secret summary the answer never shows."',
].join("\n");

describe("POST /profile/scan/linkedin", () => {
  it("refuses no session with 401", async () => {
    expect((await post("/profile/scan/linkedin", { profile: PROFILE_CSV }, {})).status).toBe(401);
    expect(saved).toEqual([]);
  });

  it("audits the export, stores the scan and never answers its text", async () => {
    const res = await post("/profile/scan/linkedin", {
      profile: PROFILE_CSV,
      skills: "Name\nGo\nKafka",
    });
    expect([res.status, JSON.parse(res.body)]).toEqual([
      200,
      { outcome: "ok", findings: [{ code: "linkedin_few_skills", subject: null, profile: null }] },
    ]);
    expect(saved.map((s) => [s.source, s.outcome, s.findings.length])).toEqual([
      ["linkedin", "ok", 1],
    ]);
    expect(res.body).not.toContain("secret summary");
  });

  it("stores an export it can't read as invalid", async () => {
    const res = await post("/profile/scan/linkedin", { profile: "First Name\nAlex" });
    expect([res.status, JSON.parse(res.body)]).toEqual([200, { outcome: "invalid", findings: [] }]);
    expect(saved).toEqual([{ source: "linkedin", outcome: "invalid", findings: [] }]);
  });
});

const ROLE = { employer: "Initech", title: "Engineer", start: "2021-03", end: null, current: true };
const OFFICIAL = [
  {
    employer: "Initech",
    title: "Software Engineer",
    startDate: "2021-03-01",
    endDate: null,
    current: true,
  },
];

describe("POST /profile/scan/consistency", () => {
  it("stores no_record when no official record is stored", async () => {
    consistency = { official: [], claims: [{ source: "resume", ...ROLE }] };
    const res = await post("/profile/scan/consistency", {});
    expect(JSON.parse(res.body)).toEqual({ outcome: "no_record", findings: [] });
    expect(saved).toEqual([{ source: "consistency", outcome: "no_record", findings: [] }]);
  });

  it("stores no_record first when neither a record nor a profile is stored", async () => {
    const res = await post("/profile/scan/consistency", {});
    expect(JSON.parse(res.body)).toEqual({ outcome: "no_record", findings: [] });
  });

  it("refuses no session with 401, reading nothing", async () => {
    expect((await post("/profile/scan/consistency", {}, {})).status).toBe(401);
    expect(asked).toEqual([]);
  });

  it("stores no_profiles when no profile has roles to compare", async () => {
    consistency = { official: OFFICIAL, claims: [] };
    const res = await post("/profile/scan/consistency", {});
    expect(JSON.parse(res.body)).toEqual({ outcome: "no_profiles", findings: [] });
  });

  it("finds a title that disagrees with the official record, naming the profile", async () => {
    consistency = { official: OFFICIAL, claims: [{ source: "linkedin", ...ROLE }] };
    const res = await post("/profile/scan/consistency", {});
    expect([res.status, JSON.parse(res.body)]).toEqual([
      200,
      {
        outcome: "ok",
        findings: [{ code: "title_mismatch", subject: "Initech", profile: "linkedin" }],
      },
    ]);
  });

  it("answers 503 when the stored profiles can't be read", async () => {
    failConsistency = true;
    const res = await post("/profile/scan/consistency", {});
    expect(res.status).toBe(503);
    expect(res.body).not.toContain("secret detail");
    expect(saved).toEqual([]);
  });
});

describe("GET /profile/scans", () => {
  it("answers each source's newest scan, codes and subjects only", async () => {
    latest = [
      {
        source: "github",
        outcome: "ok",
        createdAt: new Date("2026-12-18T10:00:00Z"),
        findings: [
          {
            source: "github",
            code: "github_repo_no_license",
            subject: "ledger-tools",
            profile: null,
          },
        ],
      },
      {
        source: "site",
        outcome: "robots_disallow",
        createdAt: new Date("2026-12-18T11:00:00Z"),
        findings: [],
      },
    ];
    const res = await send(server, { method: "GET", path: "/profile/scans", headers: { cookie } });
    expect([res.status, JSON.parse(res.body)]).toEqual([
      200,
      {
        scans: [
          {
            source: "github",
            outcome: "ok",
            scannedAt: "2026-12-18T10:00:00.000Z",
            findings: [{ code: "github_repo_no_license", subject: "ledger-tools", profile: null }],
          },
          {
            source: "site",
            outcome: "robots_disallow",
            scannedAt: "2026-12-18T11:00:00.000Z",
            findings: [],
          },
        ],
      },
    ]);
  });

  it("leaves out a stored scan whose outcome isn't on the fixed list", async () => {
    latest = [
      {
        source: "site",
        outcome: "bogus",
        createdAt: new Date("2026-12-18T11:00:00Z"),
        findings: [],
      },
    ];
    const res = await send(server, { method: "GET", path: "/profile/scans", headers: { cookie } });
    expect([res.status, JSON.parse(res.body)]).toEqual([200, { scans: [] }]);
  });

  it("answers 503 without the store's error when the scans can't be read", async () => {
    failLatest = true;
    const res = await send(server, { method: "GET", path: "/profile/scans", headers: { cookie } });
    expect(res.status).toBe(503);
    expect(res.body).not.toContain("secret detail");
  });

  it("refuses no session with 401", async () => {
    expect(
      (await send(server, { method: "GET", path: "/profile/scans", headers: {} })).status,
    ).toBe(401);
  });
});

// Synthetic job lines and profile text: Kafka in both jobs, Go in one; the resume says Kafka.
const JOBS = [
  ["5+ years with Kafka", "We write Go services. A secret posting line the answer never shows."],
  ["Experience with Kafka"],
];
const RESUME: ProfileText = { profile: "resume", text: "Built Kafka pipelines.", tags: [] };

describe("POST /profile/scan/keywords", () => {
  it("refuses no session with 401, reading nothing", async () => {
    expect((await post("/profile/scan/keywords", {}, {})).status).toBe(401);
    expect(asked).toEqual([]);
  });

  it("stores no_jobs when no job is in the queue band", async () => {
    keywordInput = { jobs: [], profiles: [RESUME] };
    const res = await post("/profile/scan/keywords", {});
    expect(JSON.parse(res.body)).toEqual({ outcome: "no_jobs", findings: [] });
    expect(saved).toEqual([{ source: "keywords", outcome: "no_jobs", findings: [] }]);
  });

  it("stores no_profiles when every profile is empty", async () => {
    keywordInput = { jobs: JOBS, profiles: [{ profile: "linkedin", text: "  ", tags: [" "] }] };
    const res = await post("/profile/scan/keywords", {});
    expect(JSON.parse(res.body)).toEqual({ outcome: "no_profiles", findings: [] });
    expect(saved).toEqual([{ source: "keywords", outcome: "no_profiles", findings: [] }]);
  });

  it("stores no_keywords when the jobs name no tracked technology", async () => {
    keywordInput = { jobs: [["Great communication", "A fast pace"]], profiles: [RESUME] };
    const res = await post("/profile/scan/keywords", {});
    expect(JSON.parse(res.body)).toEqual({ outcome: "no_keywords", findings: [] });
    expect(saved).toEqual([{ source: "keywords", outcome: "no_keywords", findings: [] }]);
  });

  it("finds each target technology a profile never names, and never answers job text", async () => {
    keywordInput = {
      jobs: JOBS,
      profiles: [RESUME, { profile: "site", text: "", tags: [] }],
    };
    const res = await post("/profile/scan/keywords", {});
    expect([res.status, JSON.parse(res.body)]).toEqual([
      200,
      {
        outcome: "ok",
        findings: [{ code: "missing_keyword", subject: "Go", profile: "resume" }],
      },
    ]);
    expect(res.body).not.toContain("secret posting line");
  });

  it("answers 503 without the store's error when the inputs can't be read", async () => {
    keywordInput = null;
    const res = await post("/profile/scan/keywords", {});
    expect(res.status).toBe(503);
    expect(res.body).not.toContain("secret detail");
    expect(saved).toEqual([]);
  });
});

describe("keywordJobs (NS-530 slice 6d)", () => {
  const queue = (id: string) => ({ id, status: "ready", fit: { band: "queue" } });
  const open = (id: string) => ({ id, requirements: [`needs ${id}`], description: `about ${id}` });

  it("keeps ready queue-band jobs in the list's order, as requirements and description", () => {
    expect(
      keywordJobs(
        [queue("b"), { id: "x", status: "ready", fit: { band: "suggest" } }, queue("a")],
        [open("a"), open("b"), open("x")],
        50,
      ),
    ).toEqual([
      ["needs b", "about b"],
      ["needs a", "about a"],
    ]);
  });

  it("drops a draft, an unscored job and a closed posting before the cap", () => {
    expect(
      keywordJobs(
        [
          queue("closed"),
          { id: "draft", status: "draft", fit: { band: "queue" } },
          { id: "unscored", status: "ready", fit: null },
          queue("a"),
          queue("b"),
        ],
        [open("draft"), open("unscored"), open("a"), open("b")],
        1,
      ),
    ).toEqual([["needs a", "about a"]]);
  });

  it("cuts a long description before matching", () => {
    const long = { id: "a", requirements: [], description: "x".repeat(MAX_KEYWORD_TEXT + 10) };
    expect(keywordJobs([queue("a")], [long], 50)[0]?.[0]?.length).toBe(MAX_KEYWORD_TEXT);
  });
});

describe("profileTexts (NS-530 slice 6d)", () => {
  const atoms = [{ what: "Built Kafka pipelines", how: ["Go"] }];

  it("gives each profile its own lines and its own skills as tags", () => {
    expect(
      profileTexts({
        resume: { atoms, skills: ["Postgres"] },
        linkedin: { atoms: [], skills: ["Rust"] },
        site: { atoms: [], skills: [] },
      }),
    ).toEqual([
      { profile: "resume", text: "Built Kafka pipelines\nGo", tags: ["Postgres"] },
      { profile: "linkedin", text: "", tags: ["Rust"] },
      { profile: "site", text: "", tags: [] },
    ]);
  });

  it("leaves the resume out before any resume import", () => {
    const texts = profileTexts({
      resume: null,
      linkedin: { atoms, skills: [] },
      site: { atoms: [], skills: [] },
    });
    expect(texts.map((p) => p.profile)).toEqual(["linkedin", "site"]);
  });
});
