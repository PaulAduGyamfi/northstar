import { createServer, type Server } from "node:http";
import type { OverlookedStrength } from "@northstar/profile";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { careerOverlookedEndpoints } from "./career-overlooked.js";
import type { ApiConfig } from "./config.js";
import { createApi } from "./server.js";
import { createSessions } from "./sessions.js";
import { portOf, type Sent, send } from "./test/http.js";

// Strengths the resume doesn't mention yet (NS-130 slice 15) over a real http server, with the
// readers faked. Invented counts only.
const HASH = "62af8704764faf8ea82fc61ce9c4c3908b6cb97d463a634e9e587d7c885db0ef"; // sha256("test-key")
const EXT_HASH = "2f50a0607c1fb6606c98272169b134502f7c188b1e17f3d1579320aa3e3fb6c4";
const WEB = "http://northstar.localhost:3100";

let server: Server;
let cookie: string;
let found: OverlookedStrength[];
let reads: number;
let failRead: boolean;

beforeEach(async () => {
  reads = 0;
  failRead = false;
  found = [];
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
      extensionTokenSha256: EXT_HASH,
      extra: careerOverlookedEndpoints({
        strengths: async () => {
          reads++;
          if (failRead) throw new Error("connection refused (secret detail)");
          return found;
        },
        labelOf: (key) => (key === "leadership" ? "Leadership" : null),
      }),
    }),
  );
});

afterEach(async () => {
  await new Promise<void>((done) => server.close(() => done()));
});

const get = (headers: Record<string, string> = { cookie }): Promise<Sent> =>
  send(server, { method: "GET", path: "/career-dna/overlooked", headers });

describe("GET /career-dna/overlooked", () => {
  it("refuses no session and the extension token with 401, reading nothing", async () => {
    expect([
      (await get({})).status,
      (await get({ authorization: "Bearer test-extension-token" })).status,
      reads,
    ]).toEqual([401, 401, 0]);
  });

  it("answers an empty list when nothing is overlooked or there is no report", async () => {
    const res = await get();
    expect([res.status, JSON.parse(res.body)]).toEqual([200, { strengths: [] }]);
  });

  it("answers each strength's label, band and counts, leaving out one the rubric dropped", async () => {
    found = [
      { key: "leadership", band: "medium", linkedin: 2, site: 1 },
      { key: "retired_dimension", band: "high", linkedin: 3, site: 0 },
    ];
    const res = await get();
    expect([res.status, JSON.parse(res.body)]).toEqual([
      200,
      {
        strengths: [
          { key: "leadership", label: "Leadership", band: "medium", linkedin: 2, site: 1 },
        ],
      },
    ]);
  });

  it("answers 503 without the error's text when a read fails", async () => {
    failRead = true;
    const res = await get();
    expect([res.status, res.body.includes("secret detail")]).toEqual([503, false]);
  });
});
