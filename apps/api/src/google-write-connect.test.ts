import { createServer, type Server } from "node:http";
import type { GoogleGrantStatus } from "@northstar/db";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { ApiConfig } from "./config.js";
import {
  CALLBACK_PATH,
  createPendingConsents,
  type GoogleConnectPorts,
  googleConnectEndpoints,
  WRITE_ROUTES,
  WRITES_CALLBACK_PATH,
} from "./google-connect.js";
import { createApi } from "./server.js";
import { createSessions } from "./sessions.js";
import { portOf, type Sent, send } from "./test/http.js";

// The write grant's endpoints (NS-415 slice 2, ADR-0052) beside the read grant's, over a real
// http server with Google and the database faked. Every code and state here is invented.
const HASH = "62af8704764faf8ea82fc61ce9c4c3908b6cb97d463a634e9e587d7c885db0ef"; // sha256("test-key")
const WEB = "http://northstar.localhost:3100";

let server: Server;
let cookie: string;
let calls: string[];
let writeStored: GoogleGrantStatus;
let writePorts: GoogleConnectPorts;
// What the write card's count answers (NS-428).
let waitingNow: () => Promise<{ replies: number; plans: number }>;

// One fake grant's ports, each call named with its grant so a test sees which one moved.
function fakePorts(
  grant: "read" | "write",
  status: () => GoogleGrantStatus,
  clear: () => void,
  redirectUri: string,
): GoogleConnectPorts {
  return {
    canConnect: true,
    status: async () => status(),
    consentUrl: ({ state }) =>
      `https://accounts.example.com/auth?${new URLSearchParams({ grant, state })}`,
    finish: async () => {
      calls.push(`${grant}:finish`);
      return "connected";
    },
    disconnect: async () => {
      calls.push(`${grant}:disconnect`);
      const deleted = status().connected;
      clear();
      return { deleted, revoked: true };
    },
    pending: createPendingConsents(() => 0),
    redirectUri,
  };
}

beforeEach(async () => {
  calls = [];
  writeStored = { connected: false };
  waitingNow = async () => ({ replies: 0, plans: 0 });
  const sessions = createSessions(() => 0);
  cookie = `ns_session=${sessions.open().token}`;
  server = createServer();
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  const port = portOf(server);
  const config: ApiConfig = { signinKeySha256: HASH, port, webOrigin: WEB };
  const readPorts = fakePorts(
    "read",
    () => ({ connected: false }),
    () => undefined,
    `http://127.0.0.1:${port}${CALLBACK_PATH}`,
  );
  writePorts = fakePorts(
    "write",
    () => writeStored,
    () => {
      writeStored = { connected: false };
    },
    `http://127.0.0.1:${port}${WRITES_CALLBACK_PATH}`,
  );
  writePorts.waiting = () => waitingNow();
  const extra = [
    ...googleConnectEndpoints(readPorts),
    ...googleConnectEndpoints(writePorts, WRITE_ROUTES),
  ];
  server.on("request", createApi({ config, sessions, extra }));
});

afterEach(async () => {
  await new Promise<void>((done) => server.close(() => done()));
});

const post = (path: string): Promise<Sent> =>
  send(server, {
    method: "POST",
    path,
    headers: { "content-type": "application/json", origin: WEB, cookie },
    body: "{}",
  });

const stateOf = (res: Sent) => new URL(JSON.parse(res.body).url as string).searchParams;

const get = (path: string): Promise<Sent> => send(server, { method: "GET", path });

describe("the write grant's routes (NS-415)", () => {
  it("refuses reading, connecting and disconnecting without a session", async () => {
    const statuses = await Promise.all(
      ["/settings/google/writes/connect", "/settings/google/writes/disconnect"].map((p) =>
        send(server, {
          method: "POST",
          path: p,
          headers: { "content-type": "application/json", origin: WEB },
          body: "{}",
        }),
      ),
    );
    const read = await get("/settings/google/writes");
    expect([read.status, ...statuses.map((s) => s.status), calls]).toEqual([401, 401, 401, []]);
  });

  it("says whether the write grant is connected, apart from the read grant", async () => {
    writeStored = {
      connected: true,
      grantId: "00000000-0000-4000-8000-0000000000bb",
      connectedAt: new Date("2026-12-10T12:00:00Z"),
      broken: false,
    };
    const res = await send(server, {
      method: "GET",
      path: "/settings/google/writes",
      headers: { cookie },
    });
    expect(JSON.parse(res.body)).toEqual({
      canConnect: true,
      status: "connected",
      connectedAt: "2026-12-10T12:00:00.000Z",
      waiting: { replies: 0, plans: 0 },
    });
  });

  it("says how many approved replies and prep plans wait to be written (NS-428)", async () => {
    waitingNow = async () => ({ replies: 2, plans: 1 });
    const res = await send(server, {
      method: "GET",
      path: "/settings/google/writes",
      headers: { cookie },
    });
    expect(JSON.parse(res.body)).toEqual({
      canConnect: true,
      status: "not_connected",
      connectedAt: null,
      waiting: { replies: 2, plans: 1 },
    });
  });

  it("still says the grant's state when counting what waits fails (NS-428)", async () => {
    waitingNow = async () => {
      throw new Error("database down");
    };
    const res = await send(server, {
      method: "GET",
      path: "/settings/google/writes",
      headers: { cookie },
    });
    expect([res.status, JSON.parse(res.body).status, JSON.parse(res.body).waiting]).toEqual([
      200,
      "not_connected",
      null,
    ]);
  });

  it("connects through the write grant's own consent and revokes only its own old grant", async () => {
    writeStored = {
      connected: true,
      grantId: "00000000-0000-4000-8000-0000000000bb",
      connectedAt: new Date("2026-12-10T12:00:00Z"),
      broken: false,
    };
    const res = await post("/settings/google/writes/connect");
    expect([res.status, stateOf(res).get("grant"), calls]).toEqual([
      200,
      "write",
      ["write:disconnect"],
    ]);
  });

  it("finishes on its own callback and sends Paul back under its own key", async () => {
    const state = stateOf(await post("/settings/google/writes/connect")).get("state") ?? "";
    const res = await get(`${WRITES_CALLBACK_PATH}?${new URLSearchParams({ state, code: "c" })}`);
    expect([res.status, res.headers.location, calls]).toEqual([
      303,
      `${WEB}/settings/google?writes=connected`,
      ["write:disconnect", "write:finish"],
    ]);
  });

  it("never finishes a write state on the read grant's callback, nor the other way", async () => {
    const writeState = stateOf(await post("/settings/google/writes/connect")).get("state") ?? "";
    const readState = stateOf(await post("/settings/google/connect")).get("state") ?? "";
    const onRead = await get(
      `${CALLBACK_PATH}?${new URLSearchParams({ state: writeState, code: "c" })}`,
    );
    const onWrite = await get(
      `${WRITES_CALLBACK_PATH}?${new URLSearchParams({ state: readState, code: "c" })}`,
    );
    expect([
      onRead.headers.location,
      onWrite.headers.location,
      calls.filter((c) => c.endsWith("finish")),
    ]).toEqual([
      `${WEB}/settings/google?result=expired`,
      `${WEB}/settings/google?writes=expired`,
      [],
    ]);
  });

  it("disconnects only the write grant", async () => {
    writeStored = {
      connected: true,
      grantId: "00000000-0000-4000-8000-0000000000bb",
      connectedAt: new Date("2026-12-10T12:00:00Z"),
      broken: false,
    };
    const res = await post("/settings/google/writes/disconnect");
    expect([JSON.parse(res.body), calls]).toEqual([
      { result: "disconnected" },
      ["write:disconnect"],
    ]);
  });
});
