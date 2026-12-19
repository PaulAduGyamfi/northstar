import { createServer, type Server } from "node:http";
import type { FootprintEntry } from "@northstar/domain";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { ApiConfig } from "./config.js";
import { type FootprintPorts, footprintEndpoints } from "./footprint.js";
import { createApi } from "./server.js";
import { createSessions } from "./sessions.js";
import { portOf, type Sent, send } from "./test/http.js";

// "Where recruiters can find you" (NS-555) over a real http server, with the database faked.
// Invented profile links only.
const HASH = "62af8704764faf8ea82fc61ce9c4c3908b6cb97d463a634e9e587d7c885db0ef"; // sha256("test-key")
const WEB = "http://northstar.localhost:3100";
const GITHUB: FootprintEntry = {
  site: "github",
  status: "exists",
  link: "https://github.com/example-dev",
};

let server: Server;
let cookie: string;
let saves: FootprintEntry[];
let ports: FootprintPorts;

beforeEach(async () => {
  saves = [];
  const stored = new Map<string, FootprintEntry>();
  ports = {
    read: async () => [...stored.values()],
    save: async (entry) => {
      saves.push(entry);
      const saved = JSON.stringify(stored.get(entry.site)) !== JSON.stringify(entry);
      stored.set(entry.site, entry);
      return { ok: true, saved };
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
      extra: footprintEndpoints({ read: () => ports.read(), save: (e) => ports.save(e) }),
    }),
  );
});

afterEach(async () => {
  await new Promise<void>((done) => server.close(() => done()));
});

const get = (withCookie = true): Promise<Sent> =>
  send(server, {
    method: "GET",
    path: "/profile/footprint",
    headers: withCookie ? { cookie } : {},
  });

const post = (body: unknown, withCookie = true): Promise<Sent> =>
  send(server, {
    method: "POST",
    path: "/profile/footprint",
    headers: { "content-type": "application/json", origin: WEB, ...(withCookie ? { cookie } : {}) },
    body: JSON.stringify(body),
  });

describe("who may call them", () => {
  it("refuses a request without a session with 401, and stores nothing", async () => {
    const read = await get(false);
    const write = await post(GITHUB, false);
    expect([read.status, write.status, saves]).toEqual([401, 401, []]);
  });
});

describe("reading the checklist", () => {
  it("lists every site in priority order, missing before anything is saved", async () => {
    const res = await get();
    const rows = JSON.parse(res.body).rows;
    expect([res.status, rows.length, rows[0]]).toEqual([
      200,
      16,
      { site: "linkedin", status: "missing", link: null, setAndForget: false, priority: 1 },
    ]);
  });

  it("shows a saved status and link on its site's row", async () => {
    await post(GITHUB);
    const rows = JSON.parse((await get()).body).rows;
    expect(rows[1]).toEqual({ ...GITHUB, setAndForget: false, priority: 2 });
  });

  it("answers 503 when it can't be read", async () => {
    ports.read = async () => {
      throw new Error("database down");
    };
    const res = await get();
    expect([res.status, JSON.parse(res.body)]).toEqual([503, { error: "unavailable" }]);
  });
});

describe("saving one site", () => {
  it("stores it through the write path and says it was saved", async () => {
    const res = await post(GITHUB);
    expect([res.status, JSON.parse(res.body), saves]).toEqual([200, { saved: true }, [GITHUB]]);
  });

  it("says nothing changed when the same status and link are saved again", async () => {
    await post(GITHUB);
    expect(JSON.parse((await post(GITHUB)).body)).toEqual({ saved: false });
  });

  it("takes a blank link on a missing site as no link", async () => {
    const res = await post({ site: "github", status: "missing", link: "" });
    expect([res.status, saves]).toEqual([200, [{ site: "github", status: "missing", link: null }]]);
  });

  it("refuses a link on another site's host by code, never the link, and stores nothing", async () => {
    const res = await post({ ...GITHUB, link: "https://gitlab.example/example-dev" });
    expect([res.status, res.body, saves]).toEqual([
      400,
      JSON.stringify({ error: "invalid:link_host" }),
      [],
    ]);
  });

  it("refuses an existing profile with no link", async () => {
    const res = await post({ ...GITHUB, link: null });
    expect([res.status, res.body]).toEqual([400, JSON.stringify({ error: "invalid:link_needed" })]);
  });

  it("refuses a site it doesn't know before the write path sees it", async () => {
    const res = await post({ ...GITHUB, site: "myspace" });
    expect([res.status, saves]).toEqual([400, []]);
  });

  it("passes on the write path's own refusal as a code", async () => {
    ports.save = async () => ({ ok: false, problem: "link_not_https" });
    const res = await post(GITHUB);
    expect([res.status, res.body]).toEqual([
      400,
      JSON.stringify({ error: "invalid:link_not_https" }),
    ]);
  });

  it("answers 503 when it can't be stored", async () => {
    ports.save = async () => {
      throw new Error("database down");
    };
    const res = await post(GITHUB);
    expect([res.status, JSON.parse(res.body)]).toEqual([503, { error: "unavailable" }]);
  });
});
