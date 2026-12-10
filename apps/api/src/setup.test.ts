import { createServer, type Server } from "node:http";
import type { SetupFacts } from "@northstar/db";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { ApiConfig } from "./config.js";
import { createApi } from "./server.js";
import { createSessions } from "./sessions.js";
import { isRealKey, setupEndpoints } from "./setup.js";
import { portOf, type Sent, send } from "./test/http.js";

// What's set up (NS-297) over a real http server, with the database read faked.
const HASH = "62af8704764faf8ea82fc61ce9c4c3908b6cb97d463a634e9e587d7c885db0ef"; // sha256("test-key")
// The real SHA-256 of "test-extension-token": a 401 below proves the session route ignores it.
const EXT_HASH = "2f50a0607c1fb6606c98272169b134502f7c188b1e17f3d1579320aa3e3fb6c4";
const WEB = "http://northstar.localhost:3100";

const FACTS: SetupFacts = {
  resume: true,
  contact: false,
  address: true,
  factualAnswers: true,
  preferences: false,
  companySource: true,
  notifications: false,
  running: true,
  googleWorking: false,
  googleConnected: true,
  findingJobs: true,
  preparing: false,
  sending: true,
  browserReady: false,
  sendingUnpaused: true,
};

let server: Server;
let cookie: string;
let read: () => Promise<SetupFacts>;
let reads: number;

beforeEach(async () => {
  reads = 0;
  read = async () => FACTS;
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
      extra: setupEndpoints({
        read: () => {
          reads++;
          return read();
        },
        claudeKey: true,
      }),
    }),
  );
});

afterEach(async () => {
  await new Promise<void>((done) => server.close(() => done()));
});

const get = (headers: Record<string, string> = { cookie }): Promise<Sent> =>
  send(server, { method: "GET", path: "/setup", headers });

describe("GET /setup (NS-297)", () => {
  it("refuses no session and the extension token with 401, reading nothing", async () => {
    expect([
      (await get({})).status,
      (await get({ authorization: "Bearer test-extension-token" })).status,
      reads,
    ]).toEqual([401, 401, 0]);
  });

  it("answers each step as yes or no, with whether a Claude key is set, and nothing else", async () => {
    const res = await get();
    const body = JSON.parse(res.body);
    expect([res.status, body]).toEqual([200, { ...FACTS, claudeKey: true }]);
    expect(Object.values(body).every((v) => typeof v === "boolean")).toBe(true);
  });

  it("drops anything else the read hands back, such as a value or an id", async () => {
    read = async () =>
      ({ ...FACTS, email: "test@example.com", candidateId: "c-1" }) as unknown as SetupFacts;
    const res = await get();
    expect(Object.keys(JSON.parse(res.body)).sort()).toEqual(
      Object.keys({ ...FACTS, claudeKey: true }).sort(),
    );
    expect(res.body.includes("example.com")).toBe(false);
  });

  it("answers 503 without the database's message when the read fails", async () => {
    read = async () => {
      throw new Error("connection refused (secret detail)");
    };
    const res = await get();
    expect([res.status, res.body.includes("secret")]).toEqual([503, false]);
  });
});

describe("isRealKey (NS-377)", () => {
  it("counts a set key and never an unset, blank or placeholder one", () => {
    expect([
      isRealKey("sk-test-key"),
      isRealKey(undefined),
      isRealKey("  "),
      isRealKey("change-me"),
      isRealKey(" sk-change-me "),
    ]).toEqual([true, false, false, false, false]);
  });
});
