import { createServer, type Server } from "node:http";
import type { ConfirmDuplicateResult, DismissResult, DuplicateSuggestionItem } from "@northstar/db";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { ApiConfig } from "./config.js";
import { duplicateEndpoints } from "./duplicates.js";
import { createApi } from "./server.js";
import { createSessions } from "./sessions.js";
import { portOf, type Sent, send } from "./test/http.js";

// Saved jobs that look like the same role (NS-284) over a real http server, with the readers
// faked. Invented companies, titles and ids only.
const HASH = "62af8704764faf8ea82fc61ce9c4c3908b6cb97d463a634e9e587d7c885db0ef"; // sha256("test-key")
const WEB = "http://northstar.localhost:3100";
const SUGGESTION = "3f1c2b4a-5d6e-4f70-8a9b-0c1d2e3f4a5b";

let server: Server;
let cookie: string;
let items: DuplicateSuggestionItem[] | "throw";
let answer: DismissResult | "throw";
let dismissed: string[];
let confirmation: ConfirmDuplicateResult = { ok: true, status: "confirmed" };

const item = (over: Partial<DuplicateSuggestionItem> = {}): DuplicateSuggestionItem => ({
  suggestionId: SUGGESTION,
  similarity: 0.934,
  suggestedAt: new Date("2026-12-01T08:00:00Z"),
  jobs: [
    { jobId: "a", title: "Backend Engineer", company: "Initech" },
    { jobId: "b", title: "Backend Engineer II", company: null },
  ],
  ...over,
});

beforeEach(async () => {
  items = [];
  answer = { ok: true, status: "dismissed" };
  dismissed = [];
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
      extra: duplicateEndpoints({
        list: async () => {
          if (items === "throw") throw new Error("connection refused (secret detail)");
          return items;
        },
        confirm: async () => confirmation,
        dismiss: async (id) => {
          dismissed.push(id);
          if (answer === "throw") throw new Error("connection refused (secret detail)");
          return answer;
        },
      }),
    }),
  );
});

afterEach(async () => {
  await new Promise<void>((done) => server.close(() => done()));
});

const list = (withCookie = true): Promise<Sent> =>
  send(server, {
    method: "GET",
    path: "/jobs/duplicates",
    headers: withCookie ? { cookie } : {},
  });
const dismiss = (input: unknown, withCookie = true): Promise<Sent> =>
  send(server, {
    method: "POST",
    path: "/jobs/duplicates/dismiss",
    headers: {
      ...(withCookie ? { cookie } : {}),
      origin: WEB,
      "content-type": "application/json",
    },
    body: JSON.stringify(input),
  });

describe("GET /jobs/duplicates (NS-284)", () => {
  it("refuses no session with 401", async () => {
    expect((await list(false)).status).toBe(401);
  });

  it("answers each pair with both jobs and how alike they are, as a whole percent", async () => {
    items = [item()];
    expect(JSON.parse((await list()).body)).toEqual({
      pairs: [
        {
          suggestionId: SUGGESTION,
          alike: 93,
          jobs: [
            { jobId: "a", title: "Backend Engineer", company: "Initech" },
            { jobId: "b", title: "Backend Engineer II", company: null },
          ],
        },
      ],
    });
  });

  it("takes hidden characters out of a posting's title", async () => {
    items = [
      item({
        jobs: [
          { jobId: "a", title: "Back‮end Engineer", company: "Initech" },
          { jobId: "b", title: "Backend Engineer", company: "Initech" },
        ],
      }),
    ];
    const body = JSON.parse((await list()).body);
    expect(body.pairs[0].jobs[0].title).toBe("Backend Engineer");
  });

  it("answers 503 when the list can't be read, never the error's words", async () => {
    items = "throw";
    const res = await list();
    expect([res.status, res.body.includes("secret")]).toEqual([503, false]);
  });
});

describe("POST /jobs/duplicates/dismiss (NS-284)", () => {
  it("refuses no session with 401, dismissing nothing", async () => {
    expect([(await dismiss({ suggestionId: SUGGESTION }, false)).status, dismissed]).toEqual([
      401,
      [],
    ]);
  });

  it("dismisses one suggestion and says so", async () => {
    const res = await dismiss({ suggestionId: SUGGESTION });
    expect([res.status, JSON.parse(res.body), dismissed]).toEqual([
      200,
      { result: "dismissed" },
      [SUGGESTION],
    ]);
  });

  it("says already for a pair dismissed before", async () => {
    answer = { ok: true, status: "already" };
    expect(JSON.parse((await dismiss({ suggestionId: SUGGESTION })).body)).toEqual({
      result: "already",
    });
  });

  it("answers 404 for a suggestion that isn't Paul's, and 400 for a malformed id", async () => {
    answer = { ok: false, error: { kind: "NotFound" } };
    const statuses = [
      (await dismiss({ suggestionId: SUGGESTION })).status,
      (await dismiss({ suggestionId: "not-an-id" })).status,
    ];
    expect([statuses, dismissed]).toEqual([[404, 400], [SUGGESTION]]);
  });

  it("answers 503 when the store fails, never the error's words", async () => {
    answer = "throw";
    const res = await dismiss({ suggestionId: SUGGESTION });
    expect([res.status, res.body.includes("secret")]).toEqual([503, false]);
  });
});

describe("POST /jobs/duplicates/confirm", () => {
  const confirm = (authenticated = true) =>
    send(server, {
      method: "POST",
      path: "/jobs/duplicates/confirm",
      headers: {
        origin: WEB,
        "content-type": "application/json",
        ...(authenticated ? { cookie } : {}),
      },
      body: JSON.stringify({ suggestionId: SUGGESTION }),
    });
  it("requires a session and reports explicit success or conflicting resolution", async () => {
    expect((await confirm(false)).status).toBe(401);
    confirmation = { ok: true, status: "confirmed" };
    expect(JSON.parse((await confirm()).body)).toEqual({ result: "confirmed" });
    confirmation = { ok: false, error: { kind: "AlreadyResolved" } };
    expect((await confirm()).status).toBe(409);
    answer = { ok: false, error: { kind: "AlreadyResolved" } };
    expect((await dismiss({ suggestionId: SUGGESTION })).status).toBe(409);
  });
  it("shows existing application context without changing either application", async () => {
    items = [item()];
    const pair = item();
    pair.jobs[0].application = { id: "app", status: "submitted" };
    items = [pair];
    expect(JSON.parse((await list()).body).pairs[0].jobs[0].application).toEqual({
      id: "app",
      status: "submitted",
    });
  });
});
