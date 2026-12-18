import { createServer, type Server } from "node:http";
import { buildCardView, CARD_CHOICES_OFF, PUBLIC_CARD_HEADERS } from "@northstar/domain";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { ApiConfig } from "./config.js";
import {
  cardTokenSha256,
  type PublicCardPorts,
  publicCardEndpoints,
  READS_IN_ALL,
  READS_PER_TOKEN,
  readLimits,
} from "./public-card.js";
import { createApi } from "./server.js";
import { createSessions } from "./sessions.js";
import { portOf, type Sent, send } from "./test/http.js";

// The public Career DNA card (NS-525, ADR-0081 items 6, 8 and 11) over a real node:http server on
// loopback, with fake storage. Synthetic data only.

const HASH = "62af8704764faf8ea82fc61ce9c4c3908b6cb97d463a634e9e587d7c885db0ef"; // sha256("test-key")
const WEB = "http://northstar.localhost:3100";
const LIVE = "A".repeat(43);
const REVOKED = "B".repeat(43);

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
let serving: boolean;
let counted: string[];
let stored: Map<string, unknown>;

beforeEach(async () => {
  serving = true;
  counted = [];
  stored = new Map([[cardTokenSha256(LIVE), VIEW]]);
  const ports: PublicCardPorts = {
    serving: async () => serving,
    readView: async (hash) => stored.get(hash) ?? null,
    countView: async (hash) => {
      counted.push(hash);
    },
  };
  server = createServer();
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  const config: ApiConfig = { signinKeySha256: HASH, port: portOf(server), webOrigin: WEB };
  const sessions = createSessions(() => 0);
  server.on("request", createApi({ config, sessions, extra: publicCardEndpoints(ports) }));
});

afterEach(async () => {
  await new Promise<void>((done) => server.close(() => done()));
});

const get = (path: string, headers: Record<string, string> = {}) =>
  send(server, { method: "GET", path, headers });

// Everything a visitor could tell a refusal apart by.
const shape = (r: Sent) => ({
  status: r.status,
  body: r.body,
  type: r.headers["content-type"],
  cookie: r.headers["set-cookie"],
  csp: r.headers["content-security-policy"],
});

describe("the public card (NS-525)", () => {
  it("serves a live link's page with the public headers and no cookie", async () => {
    const r = await get(`/p/${LIVE}`);
    expect({
      status: r.status,
      type: r.headers["content-type"],
      cookie: r.headers["set-cookie"],
      headers: Object.fromEntries(Object.keys(PUBLIC_CARD_HEADERS).map((h) => [h, r.headers[h]])),
      title: r.body.match(/<h1>(.*?)<\/h1>/)?.[1],
    }).toEqual({
      status: 200,
      type: "text/html; charset=utf-8",
      cookie: undefined,
      headers: PUBLIC_CARD_HEADERS,
      title: "The Builder",
    });
  });

  it("serves its image under the same token, as SVG with the same headers", async () => {
    const r = await get(`/p/${LIVE}/card.svg`);
    expect([r.status, r.headers["content-type"], r.headers["content-security-policy"]]).toEqual([
      200,
      "image/svg+xml",
      PUBLIC_CARD_HEADERS["content-security-policy"],
    ]);
  });

  it("counts a page view but not an image request", async () => {
    await get(`/p/${LIVE}`);
    await get(`/p/${LIVE}/card.svg`);
    expect(counted).toEqual([cardTokenSha256(LIVE)]);
  });

  it("answers an unknown token, a malformed one, a revoked link and a paused feature alike", async () => {
    const unknown = shape(await get(`/p/${REVOKED}`));
    const malformed = shape(await get("/p/short"));
    const dotted = shape(await get("/p/a.b"));
    const deeper = shape(await get(`/p/${LIVE}/other`));
    const image = shape(await get(`/p/${REVOKED}/card.svg`));
    serving = false;
    const off = shape(await get(`/p/${LIVE}`));
    expect([unknown, malformed, dotted, deeper, image, off]).toEqual(Array(6).fill(unknown));
  });

  it("refuses a stored view outside the allow-list with the same 404", async () => {
    stored.set(cardTokenSha256(LIVE), { ...VIEW, email: "someone@example.com" });
    const r = await get(`/p/${LIVE}`);
    expect([r.status, r.body, counted]).toEqual([404, "Not found", []]);
  });

  it("answers a storage failure with the public headers and fixed words", async () => {
    const failing = publicCardEndpoints({
      serving: async () => true,
      readView: async () => {
        throw new Error("database is down at db.example.com");
      },
      countView: async () => undefined,
    });
    const local = createServer();
    await new Promise<void>((done) => local.listen(0, "127.0.0.1", done));
    const config: ApiConfig = { signinKeySha256: HASH, port: portOf(local), webOrigin: WEB };
    local.on("request", createApi({ config, sessions: createSessions(() => 0), extra: failing }));
    const r = await send(local, { method: "GET", path: `/p/${LIVE}` });
    await new Promise<void>((done) => local.close(() => done()));
    expect([r.status, r.body, r.headers["cache-control"], r.headers["x-robots-tag"]]).toEqual([
      500,
      "Something went wrong",
      "no-store",
      "noindex",
    ]);
  });

  it("never reads the session cookie or opens a session endpoint", async () => {
    const r = await get(`/p/${LIVE}`, { cookie: "ns_session=not-a-session" });
    expect(r.status).toBe(200);
  });

  it("refuses a POST to the page with the same public 404", async () => {
    const r = await send(server, { method: "POST", path: `/p/${LIVE}`, headers: { origin: WEB } });
    expect([r.status, r.body]).toEqual([404, "Not found"]);
  });
});

describe("the public card's read limits (NS-525)", () => {
  it("allows 60 reads a minute per token, then refuses until the next minute", () => {
    let now = 0;
    const allow = readLimits(() => now);
    const first = Array.from({ length: READS_PER_TOKEN + 1 }, () => allow("t"));
    now = 60_000;
    expect([first.filter(Boolean).length, first.at(-1), allow("t")]).toEqual([
      READS_PER_TOKEN,
      false,
      true,
    ]);
  });

  it("allows 600 reads a minute in all, whatever the tokens", () => {
    const allow = readLimits(() => 0);
    const results = Array.from({ length: READS_IN_ALL + 1 }, (_, i) => allow(`t${i}`));
    expect([results.filter(Boolean).length, results.at(-1)]).toEqual([READS_IN_ALL, false]);
  });

  it("answers 429 with the public headers over the limit", async () => {
    const tight: PublicCardPorts = {
      serving: async () => true,
      readView: async () => null,
      countView: async () => undefined,
    };
    const local = createServer();
    await new Promise<void>((done) => local.listen(0, "127.0.0.1", done));
    const config: ApiConfig = { signinKeySha256: HASH, port: portOf(local), webOrigin: WEB };
    local.on(
      "request",
      createApi({
        config,
        sessions: createSessions(() => 0),
        extra: publicCardEndpoints(tight, () => false),
      }),
    );
    const r = await send(local, { method: "GET", path: `/p/${LIVE}` });
    await new Promise<void>((done) => local.close(() => done()));
    expect([r.status, r.body, r.headers["cache-control"]]).toEqual([
      429,
      "Too many requests",
      "no-store",
    ]);
  });
});
