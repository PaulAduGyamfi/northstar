import { createHash } from "node:crypto";
import { createServer, type Server } from "node:http";
import type { ManualRowInput } from "@northstar/db";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { ApiConfig } from "./config.js";
import { createApi } from "./server.js";
import { createSessions } from "./sessions.js";
import { portOf, type Sent, send } from "./test/http.js";
import { MAX_PROBLEMS_SHOWN, trackerImportEndpoints } from "./tracker-import.js";

// "Add your own tracker" (NS-510) over a real http server, with the database faked. Synthetic
// companies only (the repo is public).
const HASH = "62af8704764faf8ea82fc61ce9c4c3908b6cb97d463a634e9e587d7c885db0ef"; // sha256("test-key")
const WEB = "http://northstar.localhost:3100";
const HEADER = "company,role,applied_on,stage_reached,outcome,outcome_on,channel,notes";
const GOOD = [
  HEADER,
  "Globex,Engineer,2026-03-02,screen,rejected,2026-03-20,cold,",
  "Initech,Engineer,2026-04-01,applied,open,,referral,met at a meetup",
].join("\n");

let server: Server;
let cookie: string;
let saves: { fileSha256: string; rows: ManualRowInput[] }[];
let stored: string | null;
let failing: boolean;

beforeEach(async () => {
  saves = [];
  stored = null;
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
      extra: trackerImportEndpoints({
        rows: async () => {
          if (failing) throw new Error("db down");
          return saves.at(-1)?.rows.length ?? 0;
        },
        // Like setManualRows: the same file by hash again changes nothing.
        save: async (input) => {
          if (failing) throw new Error("db down");
          if (stored === input.fileSha256) return { status: "unchanged", rows: input.rows.length };
          stored = input.fileSha256;
          saves.push(input);
          return { status: "imported", rows: input.rows.length };
        },
      }),
    }),
  );
});

afterEach(async () => {
  await new Promise<void>((done) => server.close(() => done()));
});

const upload = (fileName: string, text: string, withCookie = true): Promise<Sent> =>
  send(server, {
    method: "POST",
    path: "/pipeline/tracker",
    headers: { "content-type": "application/json", origin: WEB, ...(withCookie ? { cookie } : {}) },
    body: JSON.stringify({ fileName, text }),
  });

const read = (withCookie = true): Promise<Sent> =>
  send(server, {
    method: "GET",
    path: "/pipeline/tracker",
    headers: withCookie ? { cookie } : {},
  });

describe("who may call it (NS-510)", () => {
  it("refuses a request without a session with 401, and stores nothing", async () => {
    const [get, post] = [await read(false), await upload("tracker.csv", GOOD, false)];
    expect([get.status, post.status, saves]).toEqual([401, 401, []]);
  });
});

describe("importing a tracker (NS-510)", () => {
  it("stores every row of a good file under the file's own hash", async () => {
    const res = await upload("tracker.csv", GOOD);
    expect([
      res.status,
      JSON.parse(res.body),
      saves.map((s) => [s.fileSha256, s.rows.length]),
    ]).toEqual([
      200,
      { outcome: "imported", rows: 2, problems: [], moreProblems: 0 },
      [[createHash("sha256").update(GOOD).digest("hex"), 2]],
    ]);
  });

  it("says nothing changed when the same file is imported again", async () => {
    await upload("tracker.csv", GOOD);
    const again = await upload("tracker.csv", GOOD);
    expect([JSON.parse(again.body).outcome, saves.length]).toEqual(["unchanged", 1]);
  });

  it("says how many rows the current import holds", async () => {
    await upload("tracker.csv", GOOD);
    const res = await read();
    expect([res.status, JSON.parse(res.body)]).toEqual([
      200,
      {
        rows: 2,
        allowed: {
          stage_reached: ["applied", "responded", "screen", "technical", "onsite", "offer"],
          outcome: ["open", "rejected", "offer", "ghosted", "withdrawn"],
          channel: ["cold", "referral", "outreach", "recruiter_inbound"],
        },
      },
    ]);
  });

  it("stores nothing when one row is bad, and names it by line, code and column only", async () => {
    const text = `${GOOD}\nHooli,Engineer,soon,applied,open,,,\n`;
    const res = await upload("tracker.csv", text);
    expect([res.status, JSON.parse(res.body), saves]).toEqual([
      200,
      {
        outcome: "refused",
        rows: 0,
        problems: [{ line: 4, code: "bad_date", column: "applied_on", position: null }],
        moreProblems: 0,
      },
      [],
    ]);
  });

  it("names an unknown column by its place and never echoes the file's text", async () => {
    const text =
      "company,role,applied_on,stage_reached,outcome,Secret Column\nAcme,X,2026-01-01,applied,open,hidden\n";
    const res = await upload("tracker.csv", text);
    expect([
      JSON.parse(res.body).problems,
      res.body.includes("Secret"),
      res.body.includes("Acme"),
      res.body.includes("tracker.csv"),
    ]).toEqual([
      [{ line: 1, code: "unknown_column", column: null, position: 6 }],
      false,
      false,
      false,
    ]);
  });

  it("lists at most 50 problems and counts the rest", async () => {
    const bad = Array.from({ length: 60 }, () => "Acme,Engineer,never,applied,open,,,");
    const res = await upload("tracker.csv", [HEADER, ...bad].join("\n"));
    const body = JSON.parse(res.body);
    expect([body.problems.length, body.moreProblems]).toEqual([MAX_PROBLEMS_SHOWN, 10]);
  });

  it("refuses a file that isn't a CSV before reading it", async () => {
    const res = await upload("tracker.xlsx", GOOD);
    expect([res.status, JSON.parse(res.body), saves]).toEqual([400, { error: "file_type" }, []]);
  });

  it("refuses an empty file", async () => {
    const res = await upload("tracker.csv", "  \n");
    expect([res.status, JSON.parse(res.body)]).toEqual([400, { error: "empty" }]);
  });

  it("answers 503 when the import can't be stored", async () => {
    failing = true;
    const res = await upload("tracker.csv", GOOD);
    expect([res.status, JSON.parse(res.body)]).toEqual([503, { error: "unavailable" }]);
  });
});
