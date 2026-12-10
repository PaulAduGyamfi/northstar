import { createServer, type Server } from "node:http";
import type { DiagnosticView } from "@northstar/db";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { ApiConfig } from "./config.js";
import { type DiagnosticPorts, diagnosticEndpoints } from "./diagnostic.js";
import { createApi } from "./server.js";
import { createSessions } from "./sessions.js";
import { portOf, type Sent, send } from "./test/http.js";

// GET /applications/diagnostic (NS-358) over a real http server, with the store faked. Synthetic
// bytes only.
const HASH = "62af8704764faf8ea82fc61ce9c4c3908b6cb97d463a634e9e587d7c885db0ef"; // sha256("test-key")
const EXT_HASH = "2f50a0607c1fb6606c98272169b134502f7c188b1e17f3d1579320aa3e3fb6c4";
const WEB = "http://northstar.localhost:3100";
const A1 = "0b6f3f8e-6a55-4c7e-9a52-5d6b2f8a1c01";
const A2 = "5b2e9c40-1a3d-4f6e-8b72-9c0d1e2f3a41";
const PNG = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 1, 2]);

const KEPT: DiagnosticView = {
  reason: "captcha",
  steps: [
    { step: "open", outcome: "done" },
    { step: "submit", outcome: "challenge" },
  ],
  screenshotPng: PNG,
  capturedAt: new Date("2026-12-09T12:00:00Z"),
  pressed: true,
};

let server: Server;
let cookie: string;
let kept: DiagnosticView | null;
let failing: boolean;

beforeEach(async () => {
  kept = KEPT;
  failing = false;
  const ports: DiagnosticPorts = {
    read: async (id) => {
      if (failing) throw new Error("database down: secret detail");
      return id === A1 ? kept : null;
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
      extra: diagnosticEndpoints(ports),
    }),
  );
});

afterEach(async () => {
  await new Promise<void>((done) => server.close(() => done()));
});

const get = (query: string, headers: Record<string, string> = { cookie }): Promise<Sent> =>
  send(server, { method: "GET", path: `/applications/diagnostic${query}`, headers });

describe("GET /applications/diagnostic", () => {
  it("answers the reason, the steps, when, and the screenshot as base64", async () => {
    const res = await get(`?id=${A1}`);
    expect([res.status, JSON.parse(res.body)]).toEqual([
      200,
      {
        reason: "captcha",
        steps: [
          { step: "open", outcome: "done" },
          { step: "submit", outcome: "challenge" },
        ],
        capturedAt: "2026-12-09T12:00:00.000Z",
        screenshotBase64: Buffer.from(PNG).toString("base64"),
        pressed: true,
      },
    ]);
  });

  it("answers null for the screenshot when only the steps were kept", async () => {
    kept = { ...KEPT, screenshotPng: null };
    expect(JSON.parse((await get(`?id=${A1}`)).body).screenshotBase64).toBe(null);
  });

  it("answers 404 not_kept when nothing was kept for the application", async () => {
    const res = await get(`?id=${A2}`);
    expect([res.status, JSON.parse(res.body).error]).toEqual([404, "not_kept"]);
  });

  it("answers 503 without the store's words when the read fails", async () => {
    failing = true;
    const res = await get(`?id=${A1}`);
    expect([res.status, res.body.includes("secret")]).toEqual([503, false]);
  });

  it("refuses no session with 401 and an id that isn't a uuid with 400", async () => {
    const statuses = [(await get(`?id=${A1}`, {})).status, (await get("?id=nope")).status];
    expect(statuses).toEqual([401, 400]);
  });
});
