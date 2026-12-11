import { createServer, type Server } from "node:http";
import type { GoogleGrantStatus } from "@northstar/db";
import { trace } from "@opentelemetry/api";
import {
  BasicTracerProvider,
  InMemorySpanExporter,
  SimpleSpanProcessor,
} from "@opentelemetry/sdk-trace-base";
import { afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { z } from "zod";
import type { ApiConfig } from "./config.js";
import {
  CONNECT_TTL_MS,
  createPendingConsents,
  type FinishKind,
  type GoogleConnectPorts,
  googleConnectEndpoints,
} from "./google-connect.js";
import { createApi } from "./server.js";
import { createSessions } from "./sessions.js";
import { portOf, type Sent, send } from "./test/http.js";

// Settings → "Gmail and Calendar" (NS-320 slice 2) over a real http server, with Google and the
// database faked. Every code and state here is invented.
const HASH = "62af8704764faf8ea82fc61ce9c4c3908b6cb97d463a634e9e587d7c885db0ef"; // sha256("test-key")
const WEB = "http://northstar.localhost:3100";

const exporter = new InMemorySpanExporter();
beforeAll(() => {
  trace.setGlobalTracerProvider(
    new BasicTracerProvider({ spanProcessors: [new SimpleSpanProcessor(exporter)] }),
  );
});

let server: Server;
let cookie: string;
let clock: number;
let calls: string[];
let finishes: { code: string; codeVerifier: string; redirectUri: string }[];
let ports: GoogleConnectPorts;
let finishKind: FinishKind | Error;
let stored: GoogleGrantStatus;
let revoked: boolean;
let canConnect: boolean;
let keyLoads: boolean;

beforeEach(async () => {
  clock = 0;
  calls = [];
  finishes = [];
  finishKind = "connected";
  stored = { connected: false };
  revoked = true;
  canConnect = true;
  keyLoads = true;
  const sessions = createSessions(() => 0);
  cookie = `ns_session=${sessions.open().token}`;
  server = createServer();
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  const config: ApiConfig = { signinKeySha256: HASH, port: portOf(server), webOrigin: WEB };
  const pending = createPendingConsents(() => clock);
  ports = {
    get canConnect() {
      return canConnect;
    },
    status: async () => stored,
    consentUrl: ({ redirectUri, state, codeChallenge }) =>
      `https://accounts.example.com/auth?${new URLSearchParams({ redirectUri, state, codeChallenge })}`,
    finish: async (at) => {
      calls.push("finish");
      finishes.push(at);
      if (finishKind instanceof Error) throw finishKind;
      return finishKind;
    },
    disconnect: async () => {
      calls.push("disconnect");
      if (!keyLoads) return null;
      const deleted = stored.connected;
      stored = { connected: false };
      return { deleted, revoked };
    },
    pending,
    redirectUri: `http://127.0.0.1:${portOf(server)}/auth/google/callback`,
  };
  server.on("request", createApi({ config, sessions, extra: googleConnectEndpoints(ports) }));
});

afterEach(async () => {
  await new Promise<void>((done) => server.close(() => done()));
});

const CONNECTED: GoogleGrantStatus = {
  connected: true,
  grantId: "00000000-0000-4000-8000-0000000000aa",
  connectedAt: new Date("2026-12-02T12:00:00Z"),
  broken: false,
};

const post = (path: string, withCookie = true): Promise<Sent> =>
  send(server, {
    method: "POST",
    path,
    headers: { "content-type": "application/json", origin: WEB, ...(withCookie ? { cookie } : {}) },
    body: "{}",
  });

const callback = (query: Record<string, string>): Promise<Sent> =>
  send(server, { method: "GET", path: `/auth/google/callback?${new URLSearchParams(query)}` });

// Starts a connect and gives the state Google would send back.
async function start(): Promise<string> {
  const res = await post("/settings/google/connect");
  const url = new URL(JSON.parse(res.body).url as string);
  return url.searchParams.get("state") ?? "";
}

describe("who may call them (NS-320)", () => {
  it("refuses reading, connecting and disconnecting without a session", async () => {
    const read = await send(server, { method: "GET", path: "/settings/google" });
    const connect = await post("/settings/google/connect", false);
    const disconnect = await post("/settings/google/disconnect", false);
    expect([read.status, connect.status, disconnect.status, calls]).toEqual([401, 401, 401, []]);
  });
});

describe("GET /settings/google (NS-320)", () => {
  it("says whether Gmail and Calendar are connected, and since when", async () => {
    stored = CONNECTED;
    const res = await send(server, {
      method: "GET",
      path: "/settings/google",
      headers: { cookie },
    });
    expect(JSON.parse(res.body)).toEqual({
      canConnect: true,
      status: "connected",
      connectedAt: "2026-12-02T12:00:00.000Z",
      // The read grant never counts waiting writes (NS-428).
      waiting: null,
    });
  });

  it("says a grant Google refused is broken", async () => {
    stored = { ...CONNECTED, broken: true };
    const res = await send(server, {
      method: "GET",
      path: "/settings/google",
      headers: { cookie },
    });
    expect(JSON.parse(res.body).status).toBe("broken");
  });
});

describe("POST /settings/google/connect (NS-320)", () => {
  it("gives a link to Google with a state and a PKCE challenge, and the loopback callback", async () => {
    const res = await post("/settings/google/connect");
    const url = new URL(JSON.parse(res.body).url as string);
    expect([
      res.status,
      url.searchParams.get("redirectUri"),
      (url.searchParams.get("state") ?? "").length,
      (url.searchParams.get("codeChallenge") ?? "").length,
    ]).toEqual([200, ports.redirectUri, 43, 43]);
  });

  it("revokes and deletes a stored grant before sending Paul to Google again", async () => {
    stored = CONNECTED;
    await post("/settings/google/connect");
    expect([calls, stored]).toEqual([["disconnect"], { connected: false }]);
  });

  it("refuses while the reads client or the vault key isn't set up, sending nowhere", async () => {
    canConnect = false;
    const noClient = await post("/settings/google/connect");
    canConnect = true;
    keyLoads = false;
    const noKey = await post("/settings/google/connect");
    expect([noClient.status, noClient.body, noKey.status, ports.pending.keys()]).toEqual([
      503,
      '{"error":"not_set_up"}',
      503,
      [],
    ]);
  });

  it("keeps only each state's SHA-256 while it waits", async () => {
    const state = await start();
    const [key] = ports.pending.keys();
    expect([ports.pending.keys().length, key === state, /^[0-9a-f]{64}$/.test(key ?? "")]).toEqual([
      1,
      false,
      true,
    ]);
  });
});

describe("only one consent waits (NS-320)", () => {
  it("makes an earlier Connect's link stop working, so two can't both finish", async () => {
    const first = await start();
    const second = await start();
    const a = await callback({ state: first, code: "a" });
    const b = await callback({ state: second, code: "b" });
    expect([a.headers.location, b.headers.location, finishes.map((f) => f.code)]).toEqual([
      `${WEB}/settings/google?result=expired`,
      `${WEB}/settings/google?result=connected`,
      ["b"],
    ]);
  });

  it("stops and says so when Google didn't confirm the old sign-in is gone", async () => {
    stored = CONNECTED;
    revoked = false;
    const res = await post("/settings/google/connect");
    expect([res.status, res.body, stored, ports.pending.keys()]).toEqual([
      409,
      '{"error":"revoke_failed"}',
      { connected: false },
      [],
    ]);
  });
});

describe("GET /auth/google/callback (NS-320)", () => {
  it("swaps the code with the state's own verifier, then sends Paul back to the page", async () => {
    const state = await start();
    const res = await callback({ state, code: "test-code", scope: "ignored" });
    expect([
      res.status,
      res.headers.location,
      res.headers["referrer-policy"],
      res.body,
      finishes.map((f) => [f.code, f.redirectUri, f.codeVerifier.length]),
    ]).toEqual([
      303,
      `${WEB}/settings/google?result=connected`,
      "no-referrer",
      "",
      [["test-code", ports.redirectUri, 43]],
    ]);
  });

  it("works once per state", async () => {
    const state = await start();
    await callback({ state, code: "test-code" });
    const again = await callback({ state, code: "test-code" });
    expect([again.headers.location, finishes.length]).toEqual([
      `${WEB}/settings/google?result=expired`,
      1,
    ]);
  });

  it("refuses a state it never issued, or none, swapping nothing", async () => {
    await start();
    const forged = await callback({ state: "x".repeat(43), code: "test-code" });
    const missing = await callback({ code: "test-code" });
    expect([forged.headers.location, missing.headers.location, finishes]).toEqual([
      `${WEB}/settings/google?result=expired`,
      `${WEB}/settings/google?result=expired`,
      [],
    ]);
  });

  it("refuses a state older than 10 minutes", async () => {
    const state = await start();
    clock += CONNECT_TTL_MS;
    const res = await callback({ state, code: "test-code" });
    expect([res.headers.location, finishes]).toEqual([`${WEB}/settings/google?result=expired`, []]);
  });

  it("says Paul said no at Google, swapping nothing and using the state up", async () => {
    const state = await start();
    const res = await callback({ state, error: "access_denied" });
    const again = await callback({ state, code: "test-code" });
    expect([res.headers.location, again.headers.location, finishes]).toEqual([
      `${WEB}/settings/google?result=declined`,
      `${WEB}/settings/google?result=expired`,
      [],
    ]);
  });

  it("words each of the gateway's answers as a fixed result", async () => {
    const results: string[] = [];
    for (const kind of [
      "refused",
      "wrong_scopes",
      "no_refresh_token",
      "already_connected",
      "unavailable",
    ] as const) {
      finishKind = kind;
      const res = await callback({ state: await start(), code: "c" });
      results.push(new URL(String(res.headers.location)).searchParams.get("result") ?? "");
    }
    expect(results).toEqual(["expired", "wrong_scopes", "try_again", "try_again", "unavailable"]);
  });

  it("says it failed when storing throws, naming nothing from the error", async () => {
    finishKind = new Error("test-refresh-token leaked into a message");
    const res = await callback({ state: await start(), code: "c" });
    expect([res.status, res.headers.location, res.body]).toEqual([
      303,
      `${WEB}/settings/google?result=failed`,
      "",
    ]);
  });

  it("never sends the code or state on in the redirect", async () => {
    const state = await start();
    const res = await callback({ state, code: "test-code" });
    const location = String(res.headers.location);
    expect([location.includes(state), location.includes("test-code")]).toEqual([false, false]);
  });
});

describe("POST /settings/google/disconnect (NS-320)", () => {
  it("revokes and deletes the grant", async () => {
    stored = CONNECTED;
    const res = await post("/settings/google/disconnect");
    expect([JSON.parse(res.body), stored]).toEqual([
      { result: "disconnected" },
      { connected: false },
    ]);
  });

  it("says when Google didn't confirm, though the copy is deleted", async () => {
    stored = CONNECTED;
    revoked = false;
    const res = await post("/settings/google/disconnect");
    expect([JSON.parse(res.body), stored]).toEqual([
      { result: "revoke_failed" },
      { connected: false },
    ]);
  });

  it("says nothing was connected", async () => {
    const res = await post("/settings/google/disconnect");
    expect(JSON.parse(res.body)).toEqual({ result: "not_connected" });
  });

  it("refuses while the vault key can't be loaded", async () => {
    keyLoads = false;
    const res = await post("/settings/google/disconnect");
    expect([res.status, res.body]).toEqual([503, '{"error":"not_set_up"}']);
  });
});

describe("an endpoint's redirect (NS-320)", () => {
  it("goes only to a plain path on the web origin, never another host", async () => {
    const sessions = createSessions(() => 0);
    const other = createServer();
    await new Promise<void>((done) => other.listen(0, "127.0.0.1", done));
    const config: ApiConfig = { signinKeySha256: HASH, port: portOf(other), webOrigin: WEB };
    const to = (path: string) => ({
      method: "GET" as const,
      path: `/to${path.length}`,
      auth: "none" as const,
      input: z.object({}),
      output: z.object({ path: z.string() }),
      redirect: (b: { path: string }) => b.path,
      handler: async () => ({ ok: true as const, body: { path } }),
    });
    const paths = [
      "/settings/google?result=ok",
      "//evil.example",
      "/x@evil.example",
      "https://evil.example",
    ];
    other.on("request", createApi({ config, sessions, extra: paths.map(to) }));
    const answers = [];
    for (const p of paths) {
      const r = await send(other, { method: "GET", path: `/to${p.length}` });
      answers.push([r.status, r.headers.location ?? null]);
    }
    await new Promise<void>((done) => other.close(() => done()));
    expect(answers).toEqual([
      [303, `${WEB}/settings/google?result=ok`],
      [500, null],
      [500, null],
      [500, null],
    ]);
  });
});

describe("what spans carry (NS-320)", () => {
  it("never puts the code, state or verifier on a span", async () => {
    exporter.reset();
    const state = await start();
    await callback({ state, code: "test-code-secret" });
    const verifier = finishes[0]?.codeVerifier ?? "missing";
    const attrs = JSON.stringify(exporter.getFinishedSpans().map((s) => s.attributes));
    expect([
      exporter.getFinishedSpans().length > 0,
      attrs.includes(state),
      attrs.includes("test-code-secret"),
      attrs.includes(verifier),
    ]).toEqual([true, false, false, false]);
  });
});

describe("a callback of an odd shape (NS-320)", () => {
  it("still sends Paul back, even with an overlong state or code", async () => {
    const res = await callback({ state: "s".repeat(5000), code: "c".repeat(5000) });
    expect([res.status, res.headers.location]).toEqual([
      303,
      `${WEB}/settings/google?result=expired`,
    ]);
  });

  it("words Google turning down the sign-in app as a setup problem", async () => {
    finishKind = "client_refused";
    const res = await callback({ state: await start(), code: "c" });
    expect(res.headers.location).toBe(`${WEB}/settings/google?result=check_setup`);
  });
});
