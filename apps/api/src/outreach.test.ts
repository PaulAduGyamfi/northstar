import { createServer, type Server } from "node:http";
import type { OutreachTargetView, TargetInput, TargetRefusal } from "@northstar/db";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { ApiConfig } from "./config.js";
import { type OutreachNoteView, outreachEndpoints } from "./outreach.js";
import { createApi } from "./server.js";
import { createSessions } from "./sessions.js";
import { portOf, type Sent, send } from "./test/http.js";

// People Paul writes to and To approve's note view (NS-538) over a real http server, with the
// database faked. Invented people at example addresses only (the repo is public).
const HASH = "62af8704764faf8ea82fc61ce9c4c3908b6cb97d463a634e9e587d7c885db0ef"; // sha256("test-key")
const WEB = "http://northstar.localhost:3100";
const APP = "11111111-1111-4111-8111-111111111111";
const TARGET = "33333333-3333-4333-8333-333333333333";
const REQUEST = "44444444-4444-4444-8444-444444444444";

const DANA: OutreachTargetView = {
  id: TARGET,
  applicationId: APP,
  contactId: null,
  firstName: "Dana",
  lastName: "Quill",
  role: "team_engineer",
  knownFrom: "none",
  email: "dana.quill@initech.example",
  emailStatus: "pattern_guess",
  createdAt: new Date("2026-12-19T06:00:00.000Z"),
  optedOut: false,
};

const NOTE: OutreachNoteView = {
  to: "dana.quill@initech.example",
  emailStatus: "pattern_guess",
  subject: "About the Backend Engineer role",
  body: "Hi Dana, I'm applying for the Backend Engineer role at Initech.",
  cites: ["atom-1"],
};

let server: Server;
let cookie: string;
let added: Omit<TargetInput, "candidateId">[];
let refusal: TargetRefusal | null;
let failing: boolean;

beforeEach(async () => {
  added = [];
  refusal = null;
  failing = false;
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
      extra: outreachEndpoints({
        targets: async (applicationId) => {
          if (failing) throw new Error("db down");
          return applicationId === APP ? [DANA] : [];
        },
        add: async (input) => {
          if (refusal) return { ok: false, error: refusal };
          added.push(input);
          return { ok: true, id: TARGET };
        },
        optOut: async (targetId) => (targetId === TARGET ? "opted_out" : "not_found"),
        forget: async (targetId) => targetId === TARGET,
        note: async (requestId) => (requestId === REQUEST ? NOTE : null),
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

const person = {
  applicationId: APP,
  contactId: null,
  firstName: "Dana",
  lastName: "Quill",
  role: "team_engineer",
  knownFrom: "none",
  email: "dana.quill@initech.example",
  emailSource: "pattern",
};

describe("outreach targets (NS-538)", () => {
  it("lists an application's people with each address's status, field by field", async () => {
    const res = await get(`/outreach/targets?applicationId=${APP}`);
    expect([res.status, JSON.parse(res.body)]).toEqual([
      200,
      {
        targets: [
          {
            id: TARGET,
            firstName: "Dana",
            lastName: "Quill",
            role: "team_engineer",
            knownFrom: "none",
            email: "dana.quill@initech.example",
            emailStatus: "pattern_guess",
            fromList: false,
            optedOut: false,
            addedAt: "2026-12-19T06:00:00.000Z",
          },
        ],
      },
    ]);
  });

  it("refuses every route without a session", async () => {
    const statuses = [
      (await get(`/outreach/targets?applicationId=${APP}`, false)).status,
      (await post("/outreach/targets", person, false)).status,
      (await post("/outreach/opt-out", { targetId: TARGET }, false)).status,
      (await post("/outreach/forget", { targetId: TARGET }, false)).status,
      (await get(`/approvals/outreach?requestId=${REQUEST}`, false)).status,
    ];
    expect([statuses, added]).toEqual([[401, 401, 401, 401, 401], []]);
  });

  it("adds a person Paul picked", async () => {
    const res = await post("/outreach/targets", person);
    expect([res.status, JSON.parse(res.body), added.length]).toEqual([200, { id: TARGET }, 1]);
  });

  it("never takes the browser's word that an email from the company showed the address", async () => {
    const res = await post("/outreach/targets", { ...person, emailSource: "company_mail" });
    expect([res.status, added]).toEqual([400, []]);
  });

  it.each([
    [{ kind: "OptedOut" }, 409, "opted_out"],
    [{ kind: "NotAGuess" }, 400, "not_a_guess"],
    [{ kind: "TooManyAtCompany" }, 409, "too_many_at_company"],
    [{ kind: "InvalidTarget", fields: ["email"] }, 400, "invalid_target"],
  ] as const)("words the refusal %o by its code alone", async (r, status, error) => {
    refusal = r as TargetRefusal;
    const res = await post("/outreach/targets", person);
    expect([res.status, JSON.parse(res.body)]).toEqual([status, { error }]);
  });

  it("opts a person out, and answers not found for someone else's", async () => {
    const mine = await post("/outreach/opt-out", { targetId: TARGET });
    const other = await post("/outreach/opt-out", { targetId: APP });
    expect([mine.status, JSON.parse(mine.body), other.status]).toEqual([
      200,
      { result: "opted_out" },
      404,
    ]);
  });

  it("forgets a person, and answers not found for someone else's", async () => {
    const mine = await post("/outreach/forget", { targetId: TARGET });
    const other = await post("/outreach/forget", { targetId: APP });
    expect([mine.status, JSON.parse(mine.body), other.status]).toEqual([
      200,
      { forgotten: true },
      404,
    ]);
  });

  it("says unavailable when the list can't be read", async () => {
    failing = true;
    const res = await get(`/outreach/targets?applicationId=${APP}`);
    expect([res.status, JSON.parse(res.body)]).toEqual([503, { error: "unavailable" }]);
  });
});

describe("GET /approvals/outreach (NS-538)", () => {
  it("shows the note with its address and whether the address is a guess", async () => {
    const res = await get(`/approvals/outreach?requestId=${REQUEST}`);
    expect([res.status, JSON.parse(res.body)]).toEqual([200, NOTE]);
  });

  it("answers not found for a note it can't show (none, or the person opted out)", async () => {
    const res = await get(`/approvals/outreach?requestId=${TARGET}`);
    expect([res.status, JSON.parse(res.body)]).toEqual([404, { error: "not_found" }]);
  });
});
