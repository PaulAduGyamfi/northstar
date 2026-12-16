import { createServer, type Server } from "node:http";
import type { ProfileSettingView } from "@northstar/db";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { type AnswerPorts, answerEndpoints } from "./answers.js";
import type { ApiConfig } from "./config.js";
import { createApi } from "./server.js";
import { createSessions } from "./sessions.js";
import { portOf, type Sent, send } from "./test/http.js";

// "Answers for application forms" on Settings (NS-298 slice 4) over a real http server, with the
// database faked. Synthetic answers only.
const HASH = "62af8704764faf8ea82fc61ce9c4c3908b6cb97d463a634e9e587d7c885db0ef"; // sha256("test-key")
const WEB = "http://northstar.localhost:3100";

let server: Server;
let cookie: string;
let saves: { field: string; value: string; qualifier: string | undefined }[];
let ports: AnswerPorts;

beforeEach(async () => {
  saves = [];
  ports = {
    read: async () => [
      { field: "needs_sponsorship", qualifier: "", value: "no" },
      { field: "work_authorization", qualifier: "Germany", value: "yes" },
    ],
    save: async (field, value, qualifier) => {
      saves.push({ field, value, qualifier });
      return { ok: true, value: { saved: true } };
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
      // Through `ports` at call time, so a test can swap a port after the server starts.
      extra: answerEndpoints({
        read: () => ports.read(),
        save: (f, v, q) => ports.save(f, v, q),
      }),
    }),
  );
});

afterEach(async () => {
  await new Promise<void>((done) => server.close(() => done()));
});

const get = (withCookie = true): Promise<Sent> =>
  send(server, { method: "GET", path: "/settings/answers", headers: withCookie ? { cookie } : {} });

const post = (body: unknown, withCookie = true): Promise<Sent> =>
  send(server, {
    method: "POST",
    path: "/settings/answers",
    headers: { "content-type": "application/json", origin: WEB, ...(withCookie ? { cookie } : {}) },
    body: JSON.stringify(body),
  });

describe("GET /settings/answers (NS-298)", () => {
  it("refuses a request without a session with 401", async () => {
    expect((await get(false)).status).toBe(401);
  });

  it("answers the current answers", async () => {
    const res = await get();
    expect([res.status, JSON.parse(res.body)]).toEqual([
      200,
      {
        answers: [
          { field: "needs_sponsorship", qualifier: "", value: "no" },
          { field: "work_authorization", qualifier: "Germany", value: "yes" },
        ],
      },
    ]);
  });

  it("leaves out a stored field the page doesn't know", async () => {
    ports.read = async () =>
      [{ field: "shoe_size", qualifier: "", value: "44" }] as unknown as ProfileSettingView[];
    expect(JSON.parse((await get()).body)).toEqual({ answers: [] });
  });

  it("answers 503 when they can't be read", async () => {
    ports.read = async () => {
      throw new Error("database down");
    };
    expect([(await get()).status]).toEqual([503]);
  });
});

describe("POST /settings/answers (NS-298)", () => {
  it("refuses a request without a session with 401, and stores nothing", async () => {
    const res = await post({ field: "needs_sponsorship", value: "no", qualifier: "" }, false);
    expect([res.status, saves]).toEqual([401, []]);
  });

  it("stores a yes-or-no answer in the command's own form", async () => {
    const res = await post({ field: "needs_sponsorship", value: " Y ", qualifier: "" });
    expect([res.status, JSON.parse(res.body), saves]).toEqual([
      200,
      { saved: true },
      [{ field: "needs_sponsorship", value: "yes", qualifier: undefined }],
    ]);
  });

  it("stores a keyed answer with its country, trimmed", async () => {
    await post({ field: "work_authorization", value: "yes", qualifier: "  Canada " });
    expect(saves).toEqual([{ field: "work_authorization", value: "yes", qualifier: "Canada" }]);
  });

  it("says nothing changed when the answer is already stored", async () => {
    ports.save = async () => ({ ok: true, value: { saved: false } });
    const res = await post({ field: "needs_sponsorship", value: "no", qualifier: "" });
    expect(JSON.parse(res.body)).toEqual({ saved: false });
  });

  it("refuses a value the command would refuse, naming the check, never the value", async () => {
    const res = await post({ field: "years_of_experience", value: "about 5", qualifier: "Go" });
    expect([res.status, res.body, saves]).toEqual([
      400,
      JSON.stringify({ error: "invalid:not_whole_years" }),
      [],
    ]);
  });

  it("refuses a keyed answer with no country, skill or company", async () => {
    expect(
      (
        await post({
          field: "needs_sponsorship_future",
          value: "yes",
          qualifier: "the country where the employer operates",
        })
      ).status,
    ).toBe(400);
    const res = await post({ field: "work_authorization", value: "yes", qualifier: "  " });
    expect([res.status, res.body, saves]).toEqual([
      400,
      JSON.stringify({ error: "invalid:qualifier" }),
      [],
    ]);
  });

  it("refuses a country, skill or company on an answer that takes none", async () => {
    const res = await post({ field: "needs_sponsorship", value: "no", qualifier: "Canada" });
    expect([res.status, res.body]).toEqual([
      400,
      JSON.stringify({ error: "invalid:qualifier_not_allowed" }),
    ]);
  });

  it("refuses a field it doesn't know", async () => {
    const res = await post({ field: "shoe_size", value: "44", qualifier: "" });
    expect([res.status, saves]).toEqual([400, []]);
  });

  it("names the write path's own refusal by its code", async () => {
    ports.save = async () => ({
      ok: false,
      error: { kind: "InvalidSetting", reason: "bad_length" },
    });
    const res = await post({ field: "notice_period", value: "2 weeks", qualifier: "" });
    expect([res.status, res.body]).toEqual([400, JSON.stringify({ error: "invalid:bad_length" })]);
  });

  it("answers 503 when the answer can't be stored", async () => {
    ports.save = async () => {
      throw new Error("database down");
    };
    const res = await post({ field: "needs_sponsorship", value: "no", qualifier: "" });
    expect([res.status, JSON.parse(res.body)]).toEqual([503, { error: "unavailable" }]);
  });
});
