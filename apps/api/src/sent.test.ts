import { createServer, type Server } from "node:http";
import type { PackageAnswer, SentApplication } from "@northstar/db";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { ApiConfig } from "./config.js";
import { confirmationText, type SentPorts, sentEndpoints } from "./sent.js";
import { createApi } from "./server.js";
import { createSessions } from "./sessions.js";
import { portOf, type Sent, send } from "./test/http.js";

// GET /applications/sent (NS-327) over a real http server, with the store faked. Invented
// people, answers and pages only.
const HASH = "62af8704764faf8ea82fc61ce9c4c3908b6cb97d463a634e9e587d7c885db0ef"; // sha256("test-key")
const EXT_HASH = "2f50a0607c1fb6606c98272169b134502f7c188b1e17f3d1579320aa3e3fb6c4";
const WEB = "http://northstar.localhost:3100";
const A1 = "0b6f3f8e-6a55-4c7e-9a52-5d6b2f8a1c01";
const R1 = "5b2e9c40-1a3d-4f6e-8b72-9c0d1e2f3a41";

const SENT: SentApplication = {
  ats: "greenhouse",
  sentAt: new Date("2026-12-02T15:00:00Z"),
  approvedBy: "user",
  requestId: R1,
  confirmationHtml:
    "<html><head><title>Done</title><script>secretScript()</script></head><body><h1>Thanks for applying!</h1><p>We'll be in touch.</p></body></html>",
  // The contact fields were typed too, but they aren't package answers.
  fieldValues: {
    first_name: "Test",
    email: "test@example.com",
    question_1: "Yes, happy to relocate",
    question_2: ["Remote\u202e", "Hybrid"],
  },
  sameResume: true,
};
const ANSWERS: PackageAnswer[] = [
  { fieldName: "question_1", label: "Would you relocate?", value: "x", editable: true },
  { fieldName: "question_2", label: "How do you​ like to work?", value: "x", editable: false },
  { fieldName: "question_3", label: "Never typed", value: "x", editable: true },
];

let server: Server;
let cookie: string;
let sent: SentApplication | null;
let failing: "read" | "answers" | null;
let answers: PackageAnswer[] | null;

beforeEach(async () => {
  sent = SENT;
  failing = null;
  answers = ANSWERS;
  const ports: SentPorts = {
    read: async (id) => {
      if (failing === "read") throw new Error("database down: secret detail");
      return id === A1 ? sent : null;
    },
    answers: async (requestId) => {
      if (failing === "answers") throw new Error("database down: secret detail");
      return requestId === R1 ? answers : null;
    },
  };
  const sessions = createSessions(() => 0);
  cookie = `ns_session=${sessions.open().token}`;
  server = createServer();
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  const config: ApiConfig = { signinKeySha256: HASH, port: portOf(server), webOrigin: WEB };
  server.on(
    "request",
    createApi({ config, sessions, extensionTokenSha256: EXT_HASH, extra: sentEndpoints(ports) }),
  );
});

afterEach(async () => {
  await new Promise<void>((done) => server.close(() => done()));
});

const get = (query: string, headers: Record<string, string> = { cookie }): Promise<Sent> =>
  send(server, { method: "GET", path: `/applications/sent${query}`, headers });

describe("GET /applications/sent", () => {
  it("answers when, where, who approved it, the confirmation and the answers as typed", async () => {
    const res = await get(`?id=${A1}`);
    expect([res.status, JSON.parse(res.body)]).toEqual([
      200,
      {
        sentAt: "2026-12-02T15:00:00.000Z",
        ats: "greenhouse",
        approvedBy: "you",
        confirmation: "Thanks for applying! We'll be in touch.",
        answers: [
          { label: "Would you relocate?", value: "Yes, happy to relocate" },
          { label: "How do you like to work?", value: "Remote, Hybrid" },
        ],
        requestId: R1,
        sameResume: true,
      },
    ]);
  });

  it("never answers the contact details, the page's markup or its scripts", async () => {
    const body = (await get(`?id=${A1}`)).body;
    expect([
      body.includes("test@example.com"),
      body.includes("<h1>"),
      body.includes("secretScript"),
      body.includes("first_name"),
    ]).toEqual([false, false, false, false]);
  });

  it("cuts the confirmation's words at 200 characters", async () => {
    sent = { ...SENT, confirmationHtml: `<p>${"word ".repeat(100)}</p>` };
    const confirmation = JSON.parse((await get(`?id=${A1}`)).body).confirmation as string;
    expect([confirmation.length, confirmation.startsWith("word word")]).toEqual([200, true]);
  });

  it("answers no answers when no package is stored behind the request", async () => {
    answers = null;
    expect(JSON.parse((await get(`?id=${A1}`)).body).answers).toEqual([]);
  });

  it("says a rule approved it when one did", async () => {
    sent = { ...SENT, approvedBy: "policy" };
    expect(JSON.parse((await get(`?id=${A1}`)).body).approvedBy).toBe("rule");
  });

  it("answers 404 not_sent for an application Northstar didn't send", async () => {
    const res = await get(`?id=${R1}`);
    expect([res.status, JSON.parse(res.body).error]).toEqual([404, "not_sent"]);
  });

  it("answers 503 without the store's words when either read fails", async () => {
    const statuses: number[] = [];
    for (const f of ["read", "answers"] as const) {
      failing = f;
      const res = await get(`?id=${A1}`);
      statuses.push(res.status);
      if (res.body.includes("secret")) throw new Error("leaked");
    }
    expect(statuses).toEqual([503, 503]);
  });

  it("refuses an id that isn't a uuid with 400 and no session with 401", async () => {
    expect([(await get("?id=nope")).status, (await get(`?id=${A1}`, {})).status]).toEqual([
      400, 401,
    ]);
  });
});

describe("confirmationText", () => {
  it("gives no confirmation for a page with no words", () => {
    expect(confirmationText("<html><body><img src='x'></body></html>")).toBe(null);
  });
});
