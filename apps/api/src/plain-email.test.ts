import { createServer, type Server } from "node:http";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { ApiConfig } from "./config.js";
import { type PlainEmailPorts, plainEmailEndpoints } from "./plain-email.js";
import { createApi } from "./server.js";
import { createSessions } from "./sessions.js";
import { portOf, type Sent, send } from "./test/http.js";

// "Use my plain email on applications" (NS-479) over a real http server, the database faked.
const HASH = "62af8704764faf8ea82fc61ce9c4c3908b6cb97d463a634e9e587d7c885db0ef"; // sha256("test-key")
const WEB = "http://northstar.localhost:3100";

let server: Server;
let cookie: string;
let saves: boolean[];
let ports: PlainEmailPorts;

beforeEach(async () => {
  saves = [];
  let stored = false;
  ports = {
    read: async () => stored,
    save: async (on) => {
      saves.push(on);
      const saved = on !== stored;
      stored = on;
      return { saved };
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
      extra: plainEmailEndpoints({ read: () => ports.read(), save: (on) => ports.save(on) }),
    }),
  );
});

afterEach(async () => {
  await new Promise<void>((done) => server.close(() => done()));
});

const get = (withCookie = true): Promise<Sent> =>
  send(server, {
    method: "GET",
    path: "/settings/plain-email",
    headers: withCookie ? { cookie } : {},
  });

const post = (body: unknown, withCookie = true): Promise<Sent> =>
  send(server, {
    method: "POST",
    path: "/settings/plain-email",
    headers: { "content-type": "application/json", origin: WEB, ...(withCookie ? { cookie } : {}) },
    body: JSON.stringify(body),
  });

describe("the plain email setting (NS-479)", () => {
  it("refuses a request without a session with 401, and stores nothing", async () => {
    const read = await get(false);
    const write = await post({ on: true }, false);
    expect([read.status, write.status, saves]).toEqual([401, 401, []]);
  });

  it("answers off before Paul chooses, then his choice, and a repeat saves nothing", async () => {
    const before = JSON.parse((await get()).body);
    const first = JSON.parse((await post({ on: true })).body);
    const again = JSON.parse((await post({ on: true })).body);
    const after = JSON.parse((await get()).body);
    expect([before, first, again, after]).toEqual([
      { on: false },
      { saved: true },
      { saved: false },
      { on: true },
    ]);
  });

  it("refuses a body that isn't a yes or no with 400, and stores nothing", async () => {
    const res = await post({ on: "yes" });
    expect([res.status, saves]).toEqual([400, []]);
  });

  it("answers 503 when the database fails, never a guess", async () => {
    ports.read = async () => {
      throw new Error("down");
    };
    ports.save = async () => {
      throw new Error("down");
    };
    const read = await get();
    const write = await post({ on: false });
    expect([read.status, JSON.parse(read.body), write.status]).toEqual([
      503,
      { error: "unavailable" },
      503,
    ]);
  });
});
