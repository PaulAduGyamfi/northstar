import { createServer, type Server } from "node:http";
import type { VoiceMeasures } from "@northstar/db";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { ApiConfig } from "./config.js";
import { createApi } from "./server.js";
import { createSessions } from "./sessions.js";
import { portOf, type Sent, send } from "./test/http.js";
import { type VoicePorts, voiceEndpoints } from "./voice.js";

// How Paul writes, in the app (NS-324 slice 3), over a real http server with the database faked.
// Invented writing samples only.
const HASH = "62af8704764faf8ea82fc61ce9c4c3908b6cb97d463a634e9e587d7c885db0ef"; // sha256("test-key")
const EXT_HASH = "2f50a0607c1fb6606c98272169b134502f7c188b1e17f3d1579320aa3e3fb6c4";
const WEB = "http://northstar.localhost:3100";

// Synthetic samples in one invented person's habits.
const SAMPLES = [
  "Quick note on the release. I think we're in good shape. Happy to walk through it.",
  "I shipped the fix last night. Happy to walk through it if that helps. We're close.",
  "Thanks for the review! I'll update the docs today. Happy to walk through the change.",
  "I didn't expect the load test to pass. It did. We're ready for Monday.",
  "Short update: the migration is done. I think the rollback plan held up well.",
];

const MEASURES: VoiceMeasures = {
  samples: 5,
  words: 80,
  sentenceWords: 7,
  contractionsPer100: 6.3,
  iPer100: 7.5,
  wePer100: 3.8,
  exclamationShare: 0.07,
  phrases: ["happy to walk through", "in good shape"],
};

let server: Server;
let cookie: string;
let saved: VoiceMeasures[];
let reviews: { version: number; keep: string[]; drop: string[] }[];
let newest: Awaited<ReturnType<VoicePorts["newest"]>>;
let mismatch: boolean;
let failReads: boolean;

beforeEach(async () => {
  saved = [];
  reviews = [];
  newest = null;
  mismatch = false;
  failReads = false;
  const ports: VoicePorts = {
    newest: async () => {
      if (failReads) throw new Error("database down: happy to walk through");
      return newest;
    },
    save: async (measures) => {
      saved.push(measures);
      return { version: 3 };
    },
    review: async (input) => {
      if (mismatch) return { ok: false, error: { kind: "PhrasesMismatch" } };
      reviews.push(input);
      return { ok: true };
    },
  };
  const sessions = createSessions(() => 0);
  cookie = `ns_session=${sessions.open().token}`;
  server = createServer();
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  const config: ApiConfig = { signinKeySha256: HASH, port: portOf(server), webOrigin: WEB };
  server.on(
    "request",
    createApi({ config, sessions, extensionTokenSha256: EXT_HASH, extra: voiceEndpoints(ports) }),
  );
});

afterEach(async () => {
  await new Promise<void>((done) => server.close(() => done()));
});

const get = (path: string, withCookie = true): Promise<Sent> =>
  send(server, { method: "GET", path, headers: withCookie ? { cookie } : {} });

const post = (path: string, body: unknown, withCookie = true): Promise<Sent> =>
  send(server, {
    method: "POST",
    path,
    headers: {
      "content-type": "application/json",
      origin: WEB,
      ...(withCookie ? { cookie } : {}),
    },
    body: JSON.stringify(body),
  });

describe("who may call them", () => {
  it("refuses every endpoint without a session with 401, storing nothing", async () => {
    expect([
      (await get("/profile/voice", false)).status,
      (await post("/profile/voice/samples", { samples: SAMPLES }, false)).status,
      (await post("/profile/voice/review", { version: 1, keep: [], drop: [] }, false)).status,
    ]).toEqual([401, 401, 401]);
    expect([saved, reviews]).toEqual([[], []]);
  });
});

describe("GET /profile/voice", () => {
  it("gives nothing before the first measured version", async () => {
    const res = await get("/profile/voice");
    expect([res.status, JSON.parse(res.body)]).toEqual([200, { newest: null }]);
  });

  it("gives the newest version's measurements, whether it is reviewed and what it kept", async () => {
    newest = {
      version: 2,
      phrases: MEASURES.phrases,
      reviewed: true,
      measures: MEASURES,
      kept: ["in good shape"],
    };
    expect(JSON.parse((await get("/profile/voice")).body)).toEqual({
      newest: { version: 2, reviewed: true, measures: MEASURES, kept: ["in good shape"] },
    });
  });

  it("answers 503 unavailable when the database can't be read, never its text", async () => {
    failReads = true;
    const res = await get("/profile/voice");
    expect([res.status, JSON.parse(res.body)]).toEqual([503, { error: "unavailable" }]);
  });
});

describe("POST /profile/voice/samples", () => {
  it("measures the samples with the command's own code and stores the measurements only", async () => {
    const res = await post("/profile/voice/samples", { samples: SAMPLES });
    expect([res.status, JSON.parse(res.body)]).toEqual([200, { version: 3, phrases: 1 }]);
    expect(saved).toHaveLength(1);
    expect(saved[0]?.samples).toBe(5);
    expect(saved[0]?.phrases).toEqual(["happy to walk through"]);
    // Nothing stored holds a whole sample.
    expect(JSON.stringify(saved).includes("Quick note on the release")).toBe(false);
  });

  it("refuses too few or too many samples, an empty one and a long one, by place only", async () => {
    const long = Array.from({ length: 5001 }, () => "secretword").join(" ");
    const answers = [];
    for (const samples of [
      SAMPLES.slice(0, 4),
      [...SAMPLES, ...SAMPLES, "One more."],
      [...SAMPLES.slice(0, 3), "   ", SAMPLES[4]],
      [...SAMPLES.slice(0, 4), long],
    ]) {
      const res = await post("/profile/voice/samples", { samples });
      answers.push([res.status, JSON.parse(res.body)]);
      expect(res.body.includes("secretword")).toBe(false);
    }
    expect(answers).toEqual([
      [400, { error: "invalid:count" }],
      [400, { error: "invalid:count" }],
      [400, { error: "invalid:empty:4" }],
      [400, { error: "invalid:too_long:5" }],
    ]);
    expect(saved).toEqual([]);
  });
});

describe("POST /profile/voice/review", () => {
  it("records Paul's keep and drop decision on a version", async () => {
    const res = await post("/profile/voice/review", {
      version: 2,
      keep: ["in good shape"],
      drop: ["happy to walk through"],
    });
    expect([res.status, JSON.parse(res.body)]).toEqual([200, { status: "reviewed" }]);
    expect(reviews).toEqual([
      { version: 2, keep: ["in good shape"], drop: ["happy to walk through"] },
    ]);
  });

  it("says the version changed when the store refuses the decision", async () => {
    mismatch = true;
    const res = await post("/profile/voice/review", { version: 1, keep: ["x y"], drop: [] });
    expect([res.status, JSON.parse(res.body)]).toEqual([409, { error: "changed" }]);
  });

  it("refuses a phrase longer than the voice tables hold before asking the store", async () => {
    const res = await post("/profile/voice/review", {
      version: 1,
      keep: ["x".repeat(81)],
      drop: [],
    });
    expect(res.status).toBe(400);
    expect(reviews).toEqual([]);
  });
});
