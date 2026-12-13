import { createServer, type Server } from "node:http";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { ApiConfig } from "./config.js";
import { type FetchedLogo, inspectRasterLogo, logoEndpoints } from "./logos.js";
import { createApi } from "./server.js";
import { createSessions } from "./sessions.js";
import { portOf, send } from "./test/http.js";

const HASH = "62af8704764faf8ea82fc61ce9c4c3908b6cb97d463a634e9e587d7c885db0ef";
const WEB = "http://northstar.localhost:3100";

// Minimal PNG header with configurable IHDR width and height.
function fakePng(width: number, height: number): Uint8Array {
  const bytes = new Uint8Array(32);
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0);
  const view = new DataView(bytes.buffer);
  view.setUint32(16, width, false);
  view.setUint32(20, height, false);
  return bytes;
}

describe("inspectRasterLogo", () => {
  it("accepts crisp PNG, JPEG, WebP and ICO bytes and rejects 16x16 PNG globes and SVGs", () => {
    const svg = new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"></svg>');
    const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0, 0, 0, 0, 0]);
    const webp = new Uint8Array([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50]);
    const ico = new Uint8Array([0, 0, 1, 0, 1, 0, 32, 32, 0, 0, 0, 0]);
    expect([
      inspectRasterLogo(fakePng(64, 64)),
      inspectRasterLogo(fakePng(16, 16)),
      inspectRasterLogo(jpeg),
      inspectRasterLogo(webp),
      inspectRasterLogo(ico),
      inspectRasterLogo(svg),
    ]).toEqual(["image/png", null, "image/jpeg", "image/webp", "image/x-icon", null]);
  });
});

describe("GET /company-logo", () => {
  let server: Server;
  let cookie: string;
  let fetches: string[];
  let logosByDomain: Map<string, FetchedLogo | null>;

  beforeEach(async () => {
    fetches = [];
    logosByDomain = new Map([
      ["globex.com", { contentType: "image/png", bytes: fakePng(64, 64) }],
      ["missing.example", null],
    ]);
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
        extra: logoEndpoints({
          domains: async (name) =>
            name.toLowerCase() === "globex"
              ? ["missing.example", "globex.com"]
              : ["missing.example"],
          fetchLogo: async (domain) => {
            fetches.push(domain);
            return logosByDomain.get(domain) ?? null;
          },
        }),
      }),
    );
  });

  afterEach(async () => {
    await new Promise<void>((done) => server.close(() => done()));
  });

  it("requires a session cookie", async () => {
    const res = await send(server, { method: "GET", path: "/company-logo?company=Globex" });
    expect(res.status).toBe(401);
  });

  it("serves raster image bytes with nosniff and caches across requests", async () => {
    const first = await send(server, {
      method: "GET",
      path: "/company-logo?company=Globex",
      headers: { cookie },
    });
    const second = await send(server, {
      method: "GET",
      path: "/company-logo?company=globex",
      headers: { cookie },
    });
    expect(first.status).toBe(200);
    expect(first.headers["content-type"]).toBe("image/png");
    expect(first.headers["x-content-type-options"]).toBe("nosniff");
    expect(first.headers["cache-control"]).toContain("max-age=86400");
    expect(second.status).toBe(200);
    // Second request came straight from the in-memory cache.
    expect(fetches).toEqual(["missing.example", "globex.com"]);
  });

  it("returns 404 when no candidate domain yields a logo", async () => {
    const res = await send(server, {
      method: "GET",
      path: "/company-logo?company=NoLogoCo",
      headers: { cookie },
    });
    expect(res.status).toBe(404);
  });
});
