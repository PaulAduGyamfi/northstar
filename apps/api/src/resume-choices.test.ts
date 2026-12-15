import { createHash } from "node:crypto";
import { createServer, type Server } from "node:http";
import type { PackageResume, ResumeChoices } from "@northstar/db";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { ApiConfig } from "./config.js";
import { type ResumeChoicesPorts, resumeChoicesEndpoints } from "./resume-choices.js";
import { createApi } from "./server.js";
import { createSessions } from "./sessions.js";
import { portOf, type Sent, send } from "./test/http.js";

// Paul's choices for one job's resume (NS-413 slice 2) over a real http server, the store and
// the tailor faked. Invented ids, lines and skills only.
const HASH = "62af8704764faf8ea82fc61ce9c4c3908b6cb97d463a634e9e587d7c885db0ef"; // sha256("test-key")
const EXT_HASH = "2f50a0607c1fb6606c98272169b134502f7c188b1e17f3d1579320aa3e3fb6c4";
const WEB = "http://northstar.localhost:3100";
const J1 = "7c1d2e3f-4a5b-4c6d-8e7f-8091a2b3c4d5";
const J2 = "7c1d2e3f-4a5b-4c6d-8e7f-8091a2b3c4d6";
const A1 = "11111111-1111-4111-8111-111111111111";
const A2 = "22222222-2222-4222-8222-222222222222";
const sha = (name: string) => createHash("sha256").update(name.toLowerCase()).digest("hex");

const STORED: PackageResume = {
  pdf: new Uint8Array([1]),
  resume: {
    sections: [],
    skills: [
      { name: "Go", atomIds: [], added: false },
      { name: "Terraform", atomIds: [A1], added: true },
    ],
    notClaimed: [],
  },
  importLines: 2,
  sourceLines: { [A1]: "Built a synthetic thing", [A2]: "Ran a synthetic​ team" },
  roles: {},
  validationOk: true,
  droppedSkills: ["kafka"],
};

let server: Server;
let cookie: string;
let choices: ResumeChoices;
let saved: ResumeChoices[];
let retailored: string[];
let failing: boolean;
let tailorResult: "tailored" | "invalid" | "refused";
// Holds the tailoring until a test lets it go, to see a second save meanwhile.
let hold: Promise<void> | null;

let originalOnly = false;
beforeEach(async () => {
  originalOnly = false;
  choices = { keep: [A1], leaveOut: [], dropSkillSha256: [sha("kafka")] };
  saved = [];
  retailored = [];
  failing = false;
  tailorResult = "tailored";
  hold = null;
  const ports: ResumeChoicesPorts = {
    originalOnly: async () => originalOnly,
    readForJob: async (jobId) => {
      if (failing) throw new Error("database down");
      return jobId === J1 ? STORED : null;
    },
    read: async () => choices,
    save: async (_jobId, c) => {
      saved.push(c);
      return { ok: true, changed: true };
    },
    retailor: async (jobId) => {
      retailored.push(jobId);
      if (hold !== null) await hold;
      return tailorResult;
    },
    skillId: sha,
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
      extra: resumeChoicesEndpoints(ports),
    }),
  );
});

afterEach(async () => {
  await new Promise<void>((done) => server.close(() => done()));
});

const get = (jobId: string, headers: Record<string, string> = { cookie }): Promise<Sent> =>
  send(server, { method: "GET", path: `/jobs/resume/choices?jobId=${jobId}`, headers });
const post = (body: unknown, withCookie = true): Promise<Sent> =>
  send(server, {
    method: "POST",
    path: "/jobs/resume/choices",
    headers: { "content-type": "application/json", origin: WEB, ...(withCookie ? { cookie } : {}) },
    body: JSON.stringify(body),
  });
const choice = (c: Partial<{ keep: string[]; leaveOut: string[]; leaveOffSkills: string[] }>) => ({
  jobId: J1,
  keep: [],
  leaveOut: [],
  leaveOffSkills: [],
  ...c,
});

describe("GET /jobs/resume/choices", () => {
  it("offers every line with its choice, and the added and left-off skills, hidden characters removed", async () => {
    const res = await get(J1);
    expect([res.status, JSON.parse(res.body)]).toEqual([
      200,
      {
        lines: [
          { id: A1, text: "Built a synthetic thing", state: "keep" },
          { id: A2, text: "Ran a synthetic team", state: "auto" },
        ],
        skills: [
          { id: sha("Terraform"), name: "Terraform", off: false },
          { id: sha("kafka"), name: "kafka", off: true },
        ],
      },
    ]);
  });

  it("answers 404 for a job with no resume, 503 when the store fails and 401 signed out", async () => {
    const none = await get(J2);
    failing = true;
    const down = await get(J1);
    const out = await get(J1, {});
    expect([none.status, down.status, out.status]).toEqual([404, 503, 401]);
  });
});

describe("POST /jobs/resume/choices", () => {
  it("stores the choices by id and hash and tailors the job again at once", async () => {
    const res = await post(
      choice({ keep: [A2], leaveOut: [A1], leaveOffSkills: [sha("Terraform")] }),
    );
    expect([res.status, JSON.parse(res.body), saved, retailored]).toEqual([
      200,
      { changed: true, tailoring: "tailored" },
      [{ keep: [A2], leaveOut: [A1], dropSkillSha256: [sha("Terraform")] }],
      [J1],
    ]);
  });

  it("says when the new page failed its own check", async () => {
    tailorResult = "invalid";
    const res = await post(choice({ leaveOut: [A1] }));
    expect(JSON.parse(res.body)).toEqual({ changed: true, tailoring: "invalid" });
  });

  it("refuses a line or skill the page wasn't offered, and a line both kept and left out", async () => {
    const line = await post(choice({ keep: ["33333333-3333-4333-8333-333333333333"] }));
    const skill = await post(choice({ leaveOffSkills: [sha("Go")] }));
    const both = await post(choice({ keep: [A1], leaveOut: [A1] }));
    expect([
      [line.status, JSON.parse(line.body).error],
      [skill.status, JSON.parse(skill.body).error],
      [both.status, JSON.parse(both.body).error],
      saved.length,
    ]).toEqual([[400, "unknown_line"], [400, "unknown_skill"], [400, "keep_and_leave_out"], 0]);
  });

  it("takes one save at a time: a second while one tailors answers busy and stores nothing", async () => {
    let release = () => {};
    hold = new Promise<void>((done) => {
      release = done;
    });
    const first = post(choice({ keep: [A1] }));
    // Wait until the first save is tailoring.
    while (retailored.length === 0) await new Promise((r) => setTimeout(r, 5));
    const second = await post(choice({ leaveOut: [A1] }));
    release();
    const done = await first;
    expect([second.status, JSON.parse(second.body).error, done.status, saved.length]).toEqual([
      409,
      "busy",
      200,
      1,
    ]);
  });

  it("stores nothing for a job with no resume, and nothing signed out", async () => {
    const none = await post({ ...choice({}), jobId: J2 });
    const out = await post(choice({}), false);
    expect([none.status, out.status, saved.length, retailored.length]).toEqual([404, 401, 0, 0]);
  });
});

it("declines line edits while original-only is on, including a stale open form", async () => {
  expect((await get(J1)).status).toBe(200);
  originalOnly = true;
  expect((await get(J1)).status).toBe(409);
  const response = await post(choice({ keep: [A1] }));
  expect([response.status, JSON.parse(response.body), saved, retailored]).toEqual([
    409,
    { error: "original_only" },
    [],
    [],
  ]);
});
