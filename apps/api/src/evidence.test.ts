import { createServer, type Server } from "node:http";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { ApiConfig } from "./config.js";
import { type EvidenceBody, evidenceEndpoints } from "./evidence.js";
import { createApi } from "./server.js";
import { createSessions } from "./sessions.js";
import { portOf, type Sent, send } from "./test/http.js";

// The failure-evidence export (NS-550, ADR-0089) over a real http server, with packages/db and
// packages/funnel faked. Synthetic hashes and times only.

const HASH = "62af8704764faf8ea82fc61ce9c4c3908b6cb97d463a634e9e587d7c885db0ef"; // sha256("test-key")
const WEB = "http://northstar.localhost:3100";
const SHA = "c".repeat(64);

const BUNDLE: EvidenceBody = {
  format: "northstar.failure-evidence/1",
  generatedAt: "2026-12-19T12:00:00.000Z",
  window: { days: 30, since: "2026-11-19T12:00:00.000Z" },
  capped: false,
  stoppedInWindow: 1,
  totals: {
    items: 1,
    byReason: { form_changed: 1 },
    byAts: { greenhouse: 1 },
    byStepOutcome: { "open:done": 1 },
    byHandoffOutcome: { open: 1 },
    pressed: 1,
    withScreenshot: 0,
  },
  items: [
    {
      ref: SHA,
      ats: "greenhouse",
      reason: "form_changed",
      steps: [{ step: "open", outcome: "done" }],
      screenshotSha256: null,
      pressed: true,
      handoffOutcome: "open",
      startedAt: "2026-12-16T12:00:00.000Z",
      finishedAt: "2026-12-16T12:01:00.000Z",
    },
  ],
  bundleSha256: "d".repeat(64),
};

let server: Server;
let cookie: string;
let asked: (number | undefined)[];
let exportBundle: (days: number | undefined) => Promise<EvidenceBody>;

beforeEach(async () => {
  asked = [];
  exportBundle = async () => BUNDLE;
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
      extra: evidenceEndpoints({
        exportBundle: (days) => {
          asked.push(days);
          return exportBundle(days);
        },
      }),
    }),
  );
});

afterEach(async () => {
  await new Promise<void>((done) => server.close(() => done()));
});

const post = (body: unknown, headers: Record<string, string> = { cookie }): Promise<Sent> =>
  send(server, {
    method: "POST",
    path: "/evidence/export",
    headers: { "content-type": "application/json", origin: WEB, ...headers },
    body: JSON.stringify(body),
  });

describe("POST /evidence/export", () => {
  it("refuses a request without a session with 401 and exports nothing", async () => {
    const res = await post({}, {});
    expect([res.status, asked]).toEqual([401, []]);
  });

  it("refuses a bearer token in place of the session with 401 and exports nothing", async () => {
    const res = await post({}, { authorization: "Bearer test-extension-token" });
    expect([res.status, asked]).toEqual([401, []]);
  });

  it("answers the bundle for the default window", async () => {
    const res = await post({});
    expect([res.status, JSON.parse(res.body), asked]).toEqual([200, BUNDLE, [undefined]]);
  });

  it("passes a window of whole days and refuses one outside 7 to 365 without exporting", async () => {
    const ok = await post({ days: 90 });
    const tooLong = await post({ days: 400 });
    expect([ok.status, tooLong.status, asked]).toEqual([200, 400, [90]]);
  });

  it("answers 503 and no bundle when the export can't be read or recorded", async () => {
    exportBundle = async () => {
      throw new Error("down");
    };
    const res = await post({});
    expect([res.status, JSON.parse(res.body)]).toEqual([503, { error: "unavailable" }]);
  });

  it("refuses to answer a bundle carrying anything but a code where a code goes", async () => {
    exportBundle = async () => ({
      ...BUNDLE,
      items: [
        { ...(BUNDLE.items[0] as EvidenceBody["items"][number]), ats: "MARKER-ATS" as "other" },
      ],
    });
    const res = await post({});
    expect([res.status, res.body.includes("MARKER")]).toEqual([500, false]);
  });
});
