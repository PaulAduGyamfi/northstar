import { createServer, type Server } from "node:http";
import type { OutreachOutcome } from "@northstar/db";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { ApiConfig } from "./config.js";
import { outreachOutcomeEndpoints } from "./outreach-outcome.js";
import { createApi } from "./server.js";
import { createSessions } from "./sessions.js";
import { portOf, type Sent, send } from "./test/http.js";

// What came of writing to someone (NS-538 slice 4c-1) over a real http server, the database faked.
const HASH = "62af8704764faf8ea82fc61ce9c4c3908b6cb97d463a634e9e587d7c885db0ef"; // sha256("test-key")
const WEB = "http://northstar.localhost:3100";
const APP = "11111111-1111-4111-8111-111111111111";
const TARGET = "33333333-3333-4333-8333-333333333333";
const OTHER = "55555555-5555-4555-8555-555555555555";

let server: Server;
let cookie: string;
let recorded: [string, OutreachOutcome][];
let failing: boolean;

beforeEach(async () => {
  recorded = [];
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
      extra: outreachOutcomeEndpoints({
        record: async (targetId, outcome) => {
          if (failing) throw new Error("db down");
          if (targetId !== TARGET) return "not_found";
          const seen = recorded.some(([t, o]) => t === targetId && o === outcome);
          recorded.push([targetId, outcome]);
          return seen ? "already" : "recorded";
        },
        list: async (applicationId) => {
          if (failing) throw new Error("db down");
          return applicationId === APP ? [{ targetId: TARGET, outcome: "replied" }] : [];
        },
      }),
    }),
  );
});

afterEach(async () => {
  await new Promise<void>((done) => server.close(() => done()));
});

const post = (body: unknown, withCookie = true): Promise<Sent> =>
  send(server, {
    method: "POST",
    path: "/outreach/outcome",
    headers: { "content-type": "application/json", origin: WEB, ...(withCookie ? { cookie } : {}) },
    body: JSON.stringify(body),
  });

describe("outreach outcomes (NS-538 slice 4c-1)", () => {
  it("records an outcome once and says when it was already recorded", async () => {
    const first = await post({ targetId: TARGET, outcome: "referral" });
    const again = await post({ targetId: TARGET, outcome: "referral" });
    expect([
      [first.status, JSON.parse(first.body)],
      [again.status, JSON.parse(again.body)],
    ]).toEqual([
      [200, { result: "recorded" }],
      [200, { result: "already" }],
    ]);
  });

  it("refuses an outcome it doesn't know and a person who isn't there", async () => {
    const unknown = await post({ targetId: TARGET, outcome: "hired" });
    const missing = await post({ targetId: OTHER, outcome: "replied" });
    expect([unknown.status, missing.status, JSON.parse(missing.body).error, recorded]).toEqual([
      400,
      404,
      "not_found",
      [],
    ]);
  });

  it("needs a session", async () => {
    expect((await post({ targetId: TARGET, outcome: "replied" }, false)).status).toBe(401);
  });

  it("lists an application's outcomes", async () => {
    const res = await send(server, {
      method: "GET",
      path: `/outreach/outcomes?applicationId=${APP}`,
      headers: { cookie },
    });
    expect([res.status, JSON.parse(res.body)]).toEqual([
      200,
      { outcomes: [{ targetId: TARGET, outcome: "replied" }] },
    ]);
  });

  it("answers unavailable when the database can't be read", async () => {
    failing = true;
    const res = await post({ targetId: TARGET, outcome: "replied" });
    expect([res.status, JSON.parse(res.body).error]).toEqual([503, "unavailable"]);
  });
});
