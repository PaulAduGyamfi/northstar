import { createServer, type Server } from "node:http";
import type { OutreachTargetView, TargetInput, TargetRefusal } from "@northstar/db";
import { trace } from "@opentelemetry/api";
import {
  BasicTracerProvider,
  InMemorySpanExporter,
  SimpleSpanProcessor,
} from "@opentelemetry/sdk-trace-base";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { ApiConfig } from "./config.js";
import { type OutreachNoteView, outreachEndpoints } from "./outreach.js";
import { createReadMarks, type ReadMarks } from "./read-marks.js";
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
let optedOut: number;
let notesRead: ReadMarks;

beforeEach(async () => {
  optedOut = 0;
  notesRead = createReadMarks();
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
      extra: outreachEndpoints(
        {
          targets: async (applicationId) => {
            if (failing) throw new Error("db down");
            return applicationId === APP ? [DANA] : [];
          },
          add: async (input) => {
            if (failing) throw new Error("db down");
            if (refusal) return { ok: false, error: refusal };
            added.push(input);
            return { ok: true, id: TARGET };
          },
          optOut: async (targetId) => {
            if (failing) throw new Error("db down");
            if (targetId !== TARGET) return "not_found";
            optedOut++;
            return optedOut === 1 ? "opted_out" : "already";
          },
          forget: async (targetId) => {
            if (failing) throw new Error("db down");
            return targetId === TARGET;
          },
          note: async (requestId) => {
            if (failing) throw new Error("db down");
            return requestId === REQUEST ? NOTE : null;
          },
        },
        notesRead,
      ),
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
    [{ kind: "ApplicationNotFound" }, 404, "not_found"],
    [{ kind: "ContactNotFound" }, 404, "contact_not_found"],
    [{ kind: "AlreadyTarget" }, 409, "already_target"],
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

  it("answers already when the person had opted out before", async () => {
    await post("/outreach/opt-out", { targetId: TARGET });
    const again = await post("/outreach/opt-out", { targetId: TARGET });
    expect([again.status, JSON.parse(again.body)]).toEqual([200, { result: "already" }]);
  });

  it("says unavailable on every route when storage can't be reached", async () => {
    failing = true;
    const answers = [
      await get(`/outreach/targets?applicationId=${APP}`),
      await post("/outreach/targets", person),
      await post("/outreach/opt-out", { targetId: TARGET }),
      await post("/outreach/forget", { targetId: TARGET }),
      await get(`/approvals/outreach?requestId=${REQUEST}`),
    ].map((r) => [r.status, JSON.parse(r.body)]);
    expect(answers).toEqual(Array(5).fill([503, { error: "unavailable" }]));
  });

  it("puts no address, name or note text on any span (ADR-0085 item 4)", async () => {
    const exporter = new InMemorySpanExporter();
    trace.setGlobalTracerProvider(
      new BasicTracerProvider({ spanProcessors: [new SimpleSpanProcessor(exporter)] }),
    );
    try {
      await get(`/outreach/targets?applicationId=${APP}`);
      await post("/outreach/targets", person);
      refusal = { kind: "OptedOut" };
      await post("/outreach/targets", person);
      await get(`/approvals/outreach?requestId=${REQUEST}`);
      const spans = JSON.stringify(
        exporter.getFinishedSpans().map((s) => [s.name, s.attributes, s.status, s.events]),
      );
      expect(
        ["dana.quill@initech.example", "Dana", "Quill", "Initech", "Backend Engineer"].filter(
          (secret) => spans.includes(secret),
        ),
      ).toEqual([]);
    } finally {
      trace.disable();
    }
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

  it("marks only a note it showed as read, for To approve's Approve", async () => {
    await get(`/approvals/outreach?requestId=${REQUEST}`);
    await get(`/approvals/outreach?requestId=${TARGET}`);
    expect([notesRead.wasRead(REQUEST), notesRead.wasRead(TARGET)]).toEqual([true, false]);
  });
});
