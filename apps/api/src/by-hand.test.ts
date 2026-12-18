import { createServer, type Server } from "node:http";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { type ByHandPorts, byHandEndpoints } from "./by-hand.js";
import type { ApiConfig } from "./config.js";
import { createApi } from "./server.js";
import { createSessions } from "./sessions.js";
import { portOf, type Sent, send } from "./test/http.js";

// Paul's "I applied" and the resume he uploads, for jobs he applies to himself (NS-393 slice 2),
// over a real http server with the store faked. Invented ids only.
const HASH = "62af8704764faf8ea82fc61ce9c4c3908b6cb97d463a634e9e587d7c885db0ef"; // sha256("test-key")
const EXT_HASH = "2f50a0607c1fb6606c98272169b134502f7c188b1e17f3d1579320aa3e3fb6c4";
const WEB = "http://northstar.localhost:3100";
const A1 = "7c1e2d30-4b5a-4c6d-9e8f-0a1b2c3d4e51";
const A2 = "7c1e2d30-4b5a-4c6d-9e8f-0a1b2c3d4e52";
const PDF = new TextEncoder().encode("%PDF-1.7 synthetic");

let server: Server;
let cookie: string;
let calls: string[];
let failing: boolean;
let waiting: boolean;
let name: string | null;

beforeEach(async () => {
  calls = [];
  failing = false;
  waiting = true;
  name = "Test-Person-resume.pdf";
  const ports: ByHandPorts = {
    applied: async (id) => {
      calls.push(`applied:${id}`);
      if (failing) throw new Error("database down");
      if (id !== A1) return { ok: false, error: { kind: "NotFound" } };
      return waiting
        ? { ok: true, value: { replayed: false } }
        : { ok: false, error: { kind: "NotWaiting" } };
    },
    resume: async (id) => {
      calls.push(`resume:${id}`);
      if (failing) throw new Error("database down");
      return id === A1 ? PDF : null;
    },
    fileName: async () => name,
    onApplied: (id) => calls.push(`disarm:${id}`),
  };
  const sessions = createSessions(() => 0);
  cookie = `ns_session=${sessions.open().token}`;
  server = createServer();
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  const config: ApiConfig = { signinKeySha256: HASH, port: portOf(server), webOrigin: WEB };
  server.on(
    "request",
    createApi({ config, sessions, extensionTokenSha256: EXT_HASH, extra: byHandEndpoints(ports) }),
  );
});

afterEach(async () => {
  await new Promise<void>((done) => server.close(() => done()));
});

const applied = (applicationId: string, withCookie = true): Promise<Sent> =>
  send(server, {
    method: "POST",
    path: "/applications/applied-by-hand",
    headers: { "content-type": "application/json", origin: WEB, ...(withCookie ? { cookie } : {}) },
    body: JSON.stringify({ applicationId }),
  });
const resume = (id: string, withCookie = true): Promise<Sent> =>
  send(server, {
    method: "GET",
    path: `/applications/by-hand-resume?id=${id}`,
    headers: withCookie ? { cookie } : {},
  });

describe("POST /applications/applied-by-hand", () => {
  it("records that Paul applied himself", async () => {
    const res = await applied(A1);
    expect([res.status, JSON.parse(res.body)]).toEqual([200, { result: "submitted" }]);
  });

  it("answers 409 for an application that isn't waiting for him to apply himself", async () => {
    waiting = false;
    const res = await applied(A1);
    expect([res.status, JSON.parse(res.body)]).toEqual([409, { error: "not_waiting" }]);
  });

  it("ends a one-click arm only once the application moved (NS-522)", async () => {
    await applied(A1);
    waiting = false;
    await applied(A1);
    expect(calls).toEqual([`applied:${A1}`, `disarm:${A1}`, `applied:${A1}`]);
  });

  it("answers 404 for an application that isn't his", async () => {
    const res = await applied(A2);
    expect([res.status, JSON.parse(res.body)]).toEqual([404, { error: "not_found" }]);
  });

  it("answers 503 when the store fails, never a guess", async () => {
    failing = true;
    const res = await applied(A1);
    expect([res.status, JSON.parse(res.body)]).toEqual([503, { error: "unavailable" }]);
  });

  it("refuses without a session, recording nothing", async () => {
    const res = await applied(A1, false);
    expect([res.status, calls]).toEqual([401, []]);
  });
});

describe("GET /applications/by-hand-resume", () => {
  it("answers the job's tailored PDF", async () => {
    const res = await resume(A1);
    expect([res.status, JSON.parse(res.body)]).toEqual([
      200,
      { pdfBase64: Buffer.from(PDF).toString("base64"), fileName: "Test-Person-resume.pdf" },
    ]);
  });

  it("names the file plainly when no contact details are stored", async () => {
    name = null;
    const res = await resume(A1);
    expect(JSON.parse(res.body).fileName).toBe("resume.pdf");
  });

  it("answers 503 when the resume can't be read, never not found", async () => {
    failing = true;
    const res = await resume(A1);
    expect([res.status, JSON.parse(res.body)]).toEqual([503, { error: "unavailable" }]);
  });

  it("answers 404 when there is no resume for it", async () => {
    const res = await resume(A2);
    expect([res.status, JSON.parse(res.body)]).toEqual([404, { error: "not_found" }]);
  });

  it("refuses a malformed id or no session, reading nothing", async () => {
    expect([(await resume("not-a-uuid")).status, (await resume(A1, false)).status, calls]).toEqual([
      400,
      401,
      [],
    ]);
  });
});
