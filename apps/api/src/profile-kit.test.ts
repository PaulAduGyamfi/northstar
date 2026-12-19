import { createServer, type Server } from "node:http";
import type { OfficialPosition, ThesisProfile, ThesisView } from "@northstar/db";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { ApiConfig } from "./config.js";
import { profileKitEndpoints } from "./profile-kit.js";
import { createApi } from "./server.js";
import { createSessions } from "./sessions.js";
import { portOf, type Sent, send } from "./test/http.js";

// "Your profile kit" (NS-559) over a real http server, with the database faked. Invented roles and
// lines only, as in thesis.test.ts.
const HASH = "62af8704764faf8ea82fc61ce9c4c3908b6cb97d463a634e9e587d7c885db0ef"; // sha256("test-key")
const WEB = "http://northstar.localhost:3100";
const LATENCY = "6f1c3b9e-1d2a-4c3b-8a4e-0f1e2d3c4b5a";

const PROFILE: ThesisProfile = {
  roles: [
    {
      employer: "Initech",
      title: "Backend Engineer",
      startMonth: "2020-01",
      endMonth: null,
      current: true,
    },
  ],
  atoms: [{ id: LATENCY, roleId: null, quote: "Cut payment latency by 80% for 2 million users" }],
  skills: ["Postgres"],
};
const GOOD = "Backend engineer at Initech who cut payment latency by 80%.";
const NOW: OfficialPosition = {
  employer: "Initech",
  title: "Backend Engineer",
  startDate: "2020-01",
  endDate: null,
  current: true,
};

let server: Server;
let cookie: string;
let profile: ThesisProfile | null;
let current: ThesisView | null;
let failReads: boolean;

beforeEach(async () => {
  profile = PROFILE;
  current = { version: 1, text: GOOD, atomIds: [LATENCY], approvedAt: new Date(0) };
  failReads = false;
  const sessions = createSessions(() => 0);
  cookie = `ns_session=${sessions.open().token}`;
  server = createServer();
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  const config: ApiConfig = { signinKeySha256: HASH, port: portOf(server), webOrigin: WEB };
  const fail = (): never => {
    throw new Error("database down");
  };
  server.on(
    "request",
    createApi({
      config,
      sessions,
      extra: profileKitEndpoints({
        month: () => "2026-12",
        profile: async () => (failReads ? fail() : profile),
        current: async () => (failReads ? fail() : current),
        positions: async () => (failReads ? fail() : [NOW]),
      }),
    }),
  );
});

afterEach(async () => {
  await new Promise<void>((done) => server.close(() => done()));
});

const get = (withCookie = true): Promise<Sent> =>
  send(server, { method: "GET", path: "/profile/kit", headers: withCookie ? { cookie } : {} });

describe("GET /profile/kit", () => {
  it("refuses a request without a session with 401", async () => {
    expect((await get(false)).status).toBe(401);
  });

  it("gives the approved summary as headline and bios, with the current role in the long one", async () => {
    const res = await get();
    expect([res.status, JSON.parse(res.body)]).toEqual([
      200,
      {
        ready: true,
        headline: {
          text: GOOD,
          fits: [
            { site: "linkedin", limit: 220, fits: true },
            { site: "github", limit: 160, fits: true },
            { site: "x", limit: 160, fits: true },
            { site: "bluesky", limit: 256, fits: true },
          ],
        },
        shortBio: GOOD,
        longBio: `${GOOD} Currently Backend Engineer at Initech.`,
      },
    ]);
  });

  it("says there is no kit yet before a summary is saved", async () => {
    current = null;
    expect(JSON.parse((await get()).body)).toEqual({ ready: false, reason: "none" });
  });

  it("says the summary needs updating, without its words, once the resume no longer backs it", async () => {
    profile = { ...PROFILE, atoms: [] };
    const res = await get();
    expect([JSON.parse(res.body), res.body.includes("Initech")]).toEqual([
      { ready: false, reason: "stale" },
      false,
    ]);
  });

  it("answers 503 when it can't be read", async () => {
    failReads = true;
    const res = await get();
    expect([res.status, JSON.parse(res.body)]).toEqual([503, { error: "unavailable" }]);
  });
});
