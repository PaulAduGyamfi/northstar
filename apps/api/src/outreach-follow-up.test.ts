import { createServer, type Server } from "node:http";
import type { OutreachRefusal } from "@northstar/db";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { ApiConfig } from "./config.js";
import { outreachFollowUpEndpoints } from "./outreach-follow-up.js";
import { createApi } from "./server.js";
import { createSessions } from "./sessions.js";
import { portOf, type Sent, send } from "./test/http.js";

// "Draft a follow-up" (NS-538 slice 4c-3b) over a real http server, the database faked.
const HASH = "62af8704764faf8ea82fc61ce9c4c3908b6cb97d463a634e9e587d7c885db0ef"; // sha256("test-key")
const WEB = "http://northstar.localhost:3100";
const TARGET = "33333333-3333-4333-8333-333333333333";
const REQUEST = "44444444-4444-4444-8444-444444444444";

let server: Server;
let cookie: string;
let answer: OutreachRefusal | Error | null;
let asked: string[];

beforeEach(async () => {
  answer = null;
  asked = [];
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
      extra: outreachFollowUpEndpoints({
        file: async (targetId) => {
          asked.push(targetId);
          if (answer instanceof Error) throw answer;
          if (answer) return { ok: false, error: answer };
          return { ok: true, value: { requestId: REQUEST } };
        },
      }),
    }),
  );
});

afterEach(async () => {
  await new Promise<void>((done) => server.close(() => done()));
});

const post = (withCookie = true): Promise<Sent> =>
  send(server, {
    method: "POST",
    path: "/outreach/follow-up",
    headers: { "content-type": "application/json", origin: WEB, ...(withCookie ? { cookie } : {}) },
    body: JSON.stringify({ targetId: TARGET }),
  });

describe("POST /outreach/follow-up (NS-538 slice 4c-3b)", () => {
  it("files the follow-up for the person and answers its request id", async () => {
    const res = await post();
    expect([res.status, JSON.parse(res.body), asked]).toEqual([
      200,
      { requestId: REQUEST },
      [TARGET],
    ]);
  });

  it("needs a session", async () => {
    expect([(await post(false)).status, asked]).toEqual([401, []]);
  });

  it("answers each refusal with a fixed code", async () => {
    const codes: [number, string][] = [];
    for (const kind of [
      "TargetNotFound",
      "OptedOut",
      "ApplicationEnded",
      "DailyLimit",
      "NoFirstNote",
      "TooSoon",
      "AlreadyFollowedUp",
      "CompanyReplied",
      "WrongAddress",
    ] as const) {
      answer = { kind };
      const res = await post();
      codes.push([res.status, JSON.parse(res.body).error]);
    }
    expect(codes).toEqual([
      [404, "not_found"],
      [409, "opted_out"],
      [409, "ended"],
      [409, "daily_limit"],
      [409, "no_first_note"],
      [409, "too_soon"],
      [409, "already_followed_up"],
      [409, "company_replied"],
      [409, "not_filed"],
    ]);
  });

  it("answers unavailable when the database fails, never its message", async () => {
    answer = new TypeError("dana.quill@initech.example");
    const res = await post();
    expect([res.status, res.body.includes("initech")]).toEqual([503, false]);
  });
});
