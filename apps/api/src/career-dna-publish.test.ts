import { createServer, type Server } from "node:http";
import { buildCardView, CARD_CHOICES_OFF } from "@northstar/domain";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { type CardPublishPorts, cardPublishEndpoints } from "./career-dna-publish.js";
import { publishCode, requestCode } from "./career-dna-publish-ports.js";
import type { ApiConfig } from "./config.js";
import { createApi } from "./server.js";
import { createSessions } from "./sessions.js";
import { portOf, type Sent, send } from "./test/http.js";

// The share card's session endpoints (NS-525 part 4b) over a real node:http server on loopback,
// with fake ports. Synthetic data only.

const HASH = "62af8704764faf8ea82fc61ce9c4c3908b6cb97d463a634e9e587d7c885db0ef"; // sha256("test-key")
const WEB = "http://northstar.localhost:3100";
const CLICK = "0b0c0d0e-1111-4222-8333-444455556666";
const DECISION = "1b0c0d0e-1111-4222-8333-444455556666";
const REQUEST = "2b0c0d0e-1111-4222-8333-444455556666";
const TOKEN = "T".repeat(43);

const built = buildCardView(
  {
    report: {
      createdAt: new Date("2026-12-01T12:00:00Z"),
      archetypeLabel: "The Builder",
      dimensions: [{ key: "engineering", band: "high", points: 40, evidenceCount: 8 }],
    },
    roles: [],
  },
  CARD_CHOICES_OFF,
);
const VIEW = built.ok ? built.view : null;

let server: Server;
let cookie: string;
let ports: CardPublishPorts;
let calls: unknown[];

beforeEach(async () => {
  calls = [];
  ports = {
    status: async () => ({
      live: { publishedAt: new Date("2026-12-18T12:05:00Z"), views: 3, outOfDate: false },
      ready: null,
      waiting: null,
    }),
    request: async (input) => {
      calls.push(["request", input]);
      return { ok: true, requestId: REQUEST };
    },
    publish: async (decisionId) => {
      calls.push(["publish", decisionId]);
      return { ok: true, kind: "published", token: TOKEN };
    },
    revoke: async () => {
      calls.push(["revoke"]);
      return { revoked: true };
    },
    requestView: async () => VIEW,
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
      extra: cardPublishEndpoints({
        status: () => ports.status(),
        request: (i) => ports.request(i),
        publish: (d) => ports.publish(d),
        revoke: () => ports.revoke(),
        requestView: (id) => ports.requestView(id),
      }),
    }),
  );
});

afterEach(async () => {
  await new Promise<void>((done) => server.close(() => done()));
});

const post = (path: string, body: unknown, withCookie = true): Promise<Sent> =>
  send(server, {
    method: "POST",
    path,
    headers: {
      origin: WEB,
      "content-type": "application/json",
      ...(withCookie ? { cookie } : {}),
    },
    body: JSON.stringify(body),
  });
const get = (path: string): Promise<Sent> =>
  send(server, { method: "GET", path, headers: { cookie } });

describe("the share card's endpoints (NS-525)", () => {
  it("refuses every one without a session, and reaches nothing", async () => {
    const answers = await Promise.all([
      send(server, { method: "GET", path: "/career-dna/share" }),
      post("/career-dna/share/request", { choices: CARD_CHOICES_OFF, clickKey: CLICK }, false),
      post("/career-dna/share/publish", { decisionId: DECISION }, false),
      post("/career-dna/share/revoke", {}, false),
      send(server, { method: "GET", path: `/approvals/career-dna?requestId=${REQUEST}` }),
    ]);
    expect([answers.map((a) => a.status), calls]).toEqual([[401, 401, 401, 401, 401], []]);
  });

  it("refuses a POST from another site", async () => {
    const answers = await Promise.all(
      [
        ["/career-dna/share/revoke", {}],
        ["/career-dna/share/publish", { decisionId: DECISION }],
      ].map(([path, body]) =>
        send(server, {
          method: "POST",
          path: String(path),
          headers: {
            origin: "https://evil.example.com",
            "content-type": "application/json",
            cookie,
          },
          body: JSON.stringify(body),
        }),
      ),
    );
    expect([answers.map((a) => a.status), calls]).toEqual([[403, 403], []]);
  });

  it("says where the share card stands, with times as ISO text", async () => {
    expect(JSON.parse((await get("/career-dna/share")).body)).toEqual({
      live: { publishedAt: "2026-12-18T12:05:00.000Z", views: 3, outOfDate: false },
      ready: null,
      waiting: null,
    });
  });

  it("files Paul's choices with the page's click key", async () => {
    const choices = { ...CARD_CHOICES_OFF, employers: true };
    const r = await post("/career-dna/share/request", { choices, clickKey: CLICK });
    expect([r.status, JSON.parse(r.body), calls]).toEqual([
      200,
      { requestId: REQUEST },
      [["request", { choices, clickKey: CLICK }]],
    ]);
  });

  it("refuses a choice it doesn't know", async () => {
    const r = await post("/career-dna/share/request", {
      choices: { ...CARD_CHOICES_OFF, email: true },
      clickKey: CLICK,
    });
    expect([r.status, calls]).toEqual([400, []]);
  });

  it("words a refused filing by a fixed code", async () => {
    ports.request = async () => ({ ok: false, code: "off" });
    const r = await post("/career-dna/share/request", {
      choices: CARD_CHOICES_OFF,
      clickKey: CLICK,
    });
    expect([r.status, JSON.parse(r.body)]).toEqual([409, { error: "off" }]);
  });

  it("gives the link's token once, never cached", async () => {
    const r = await post("/career-dna/share/publish", { decisionId: DECISION });
    expect([r.status, JSON.parse(r.body), r.headers["cache-control"]]).toEqual([
      200,
      { outcome: "published", token: TOKEN },
      "no-store",
    ]);
  });

  it("answers a second publish of the same approval with no token", async () => {
    ports.publish = async () => ({ ok: true, kind: "already", state: "published" });
    const r = await post("/career-dna/share/publish", { decisionId: DECISION });
    expect(JSON.parse(r.body)).toEqual({ outcome: "already_published", token: null });
  });

  it("asks Paul to wait while the approval's undo window is open", async () => {
    ports.publish = async () => ({ ok: false, code: "wait" });
    const r = await post("/career-dna/share/publish", { decisionId: DECISION });
    expect([r.status, JSON.parse(r.body)]).toEqual([409, { error: "wait" }]);
  });

  it("words an unknown refusal as refused, never its own text", async () => {
    ports.publish = async () => ({ ok: false, code: "Something internal" });
    const r = await post("/career-dna/share/publish", { decisionId: DECISION });
    expect(JSON.parse(r.body)).toEqual({ error: "refused" });
  });

  it("revokes the live link", async () => {
    const r = await post("/career-dna/share/revoke", {});
    expect([r.status, JSON.parse(r.body), calls]).toEqual([200, { revoked: true }, [["revoke"]]]);
  });

  it("shows To approve exactly the stored card", async () => {
    const r = await get(`/approvals/career-dna?requestId=${REQUEST}`);
    expect(JSON.parse(r.body)).toEqual({ view: VIEW });
  });

  it("never shows a stored card outside the allow-list", async () => {
    ports.requestView = async () => ({ ...VIEW, email: "someone@example.com" });
    const r = await get(`/approvals/career-dna?requestId=${REQUEST}`);
    expect(r.status).toBe(404);
  });
});

describe("how the ports word a refusal (NS-525)", () => {
  it("gives each filing refusal its fixed code, and anything else refused", () => {
    const kinds = ["Off", "Paused", "NoReport", "CantShow", "AlreadyWaiting", "BadClick"];
    expect(kinds.map(requestCode)).toEqual([
      "off",
      "paused",
      "no_report",
      "cant_show",
      "already_waiting",
      "refused",
    ]);
  });

  it("gives each publish refusal its fixed code, with wait only inside the undo window", () => {
    const errors = [
      { kind: "NotApproved", reason: "UndoWindowOpen" },
      { kind: "NotApproved", reason: "Undone" },
      { kind: "Off" },
      { kind: "Paused" },
      { kind: "DailyLimit" },
      { kind: "NotFound" },
      { kind: "Changed" },
      { kind: "Failed" },
    ];
    expect(errors.map(publishCode)).toEqual([
      "wait",
      "not_approved",
      "off",
      "paused",
      "daily_limit",
      "not_found",
      "changed",
      "refused",
    ]);
  });
});
