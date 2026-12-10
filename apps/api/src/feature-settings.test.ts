import { createServer, type Server } from "node:http";
import type { StoredFeatures } from "@northstar/db";
import {
  type AutonomyPreset,
  encodeFeatureValue,
  FEATURE_SPECS,
  type FeatureKey,
  type FeatureValue,
  PRESET_KEYS,
  PRESET_VALUES,
} from "@northstar/domain";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { ApiConfig } from "./config.js";
import { type FeatureSettingsPorts, featureSettingsEndpoints } from "./feature-settings.js";
import { createApi } from "./server.js";
import { createSessions } from "./sessions.js";
import { portOf, type Sent, send } from "./test/http.js";

// Paul's feature settings (NS-319) over a real http server, with the database faked.
const HASH = "62af8704764faf8ea82fc61ce9c4c3908b6cb97d463a634e9e587d7c885db0ef"; // sha256("test-key")
const WEB = "http://northstar.localhost:3100";

let server: Server;
let cookie: string;
const FILE_SWITCHES_OFF = {
  board_poll: "off",
  job_pipeline: "off",
  apply_browser: "off",
  answer_drafts: "off",
  cover_letters: "off",
  recruiter_extract: "off",
  recruiter_replies: "off",
  follow_up_nudges: "off",
  job_embeddings: "off",
};

let saves: [FeatureKey, FeatureValue | null][];
let chosen: AutonomyPreset[];
let ports: FeatureSettingsPorts;

beforeEach(async () => {
  saves = [];
  chosen = [];
  const stored: StoredFeatures = {};
  ports = {
    // Every switch starts on since NS-398; this settings file turns them off (but discovery),
    // so a test can show Paul turning one on.
    envText: { queue_daily_cap: "3", ...FILE_SWITCHES_OFF },
    read: async () => ({ ...stored }),
    save: async (key, value) => {
      saves.push([key, value]);
      const text = value === null ? null : encodeFeatureValue(FEATURE_SPECS[key], value);
      if (value !== null && text === null) {
        return { ok: false, error: { kind: "InvalidFeatureSetting", key } };
      }
      const saved = stored[key] !== text;
      stored[key] = text;
      return { ok: true, value: { saved } };
    },
    choosePreset: async (preset) => {
      chosen.push(preset);
      let changed = 0;
      for (const key of PRESET_KEYS) {
        const text = encodeFeatureValue(FEATURE_SPECS[key], PRESET_VALUES[preset][key]);
        if (stored[key] !== text) changed += 1;
        stored[key] = text;
      }
      return { ok: true, value: { changed } };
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
      extra: featureSettingsEndpoints({
        get envText() {
          return ports.envText;
        },
        read: () => ports.read(),
        save: (k, v) => ports.save(k, v),
        choosePreset: (p) => ports.choosePreset(p),
      }),
    }),
  );
});

afterEach(async () => {
  await new Promise<void>((done) => server.close(() => done()));
});

const get = (withCookie = true): Promise<Sent> =>
  send(server, {
    method: "GET",
    path: "/settings/features",
    headers: withCookie ? { cookie } : {},
  });

const post = (body: unknown, withCookie = true): Promise<Sent> =>
  send(server, {
    method: "POST",
    path: "/settings/features",
    headers: { "content-type": "application/json", origin: WEB, ...(withCookie ? { cookie } : {}) },
    body: JSON.stringify(body),
  });

const OFF_VIEW = [
  // NS-351: checking the companies Paul watches, first.
  { key: "board_poll", kind: "switch", on: false, setByYou: false },
  { key: "job_pipeline", kind: "switch", on: false, setByYou: false },
  { key: "queue_daily_cap", kind: "count", value: 3, min: 1, max: 25, setByYou: false },
  // NS-319 slice 2: sending applications, changed in the app too.
  { key: "apply_browser", kind: "switch", on: false, setByYou: false },
  // Slice 3: answer drafts.
  { key: "answer_drafts", kind: "switch", on: false, setByYou: false },
  // NS-390: drafting cover letters.
  { key: "cover_letters", kind: "switch", on: false, setByYou: false },
  // Slice 4: the inbox steps.
  { key: "recruiter_extract", kind: "switch", on: false, setByYou: false },
  { key: "recruiter_replies", kind: "switch", on: false, setByYou: false },
  { key: "follow_up_nudges", kind: "switch", on: false, setByYou: false },
  // Slice 5: job embeddings and their threshold, which has no starting value.
  { key: "job_embeddings", kind: "switch", on: false, setByYou: false },
  { key: "duplicate_threshold", kind: "share", value: null, min: 0.5, max: 0.99, setByYou: false },
  // NS-382: on with nothing set, Paul's choice on #794.
  { key: "discovery_seed", kind: "switch", on: true, setByYou: false },
];

describe("who may call them", () => {
  it("refuses a request without a session with 401, and stores nothing", async () => {
    const read = await get(false);
    const write = await post({ key: "job_pipeline", value: true }, false);
    expect([read.status, write.status]).toEqual([401, 401]);
    expect(saves).toEqual([]);
  });
});

describe("reading the settings", () => {
  it("gives each live setting's starting value when Paul set none", async () => {
    const res = await get();
    expect([res.status, JSON.parse(res.body)]).toEqual([
      200,
      { features: OFF_VIEW, preset: "custom" },
    ]);
  });

  it("answers 503 when the settings can't be read", async () => {
    ports.read = async () => {
      throw new Error("database down");
    };
    const res = await get();
    expect([res.status, JSON.parse(res.body)]).toEqual([503, { error: "unavailable" }]);
  });
});

describe("changing a setting", () => {
  it("turns the job pipeline on and answers the settings in effect", async () => {
    const res = await post({ key: "job_pipeline", value: true });
    expect([res.status, JSON.parse(res.body)]).toEqual([
      200,
      {
        saved: true,
        preset: "custom",
        features: [
          OFF_VIEW[0],
          { key: "job_pipeline", kind: "switch", on: true, setByYou: true },
          ...OFF_VIEW.slice(2),
        ],
      },
    ]);
    expect(saves).toEqual([["job_pipeline", true]]);
  });

  it("puts a setting back to its starting value with null", async () => {
    await post({ key: "queue_daily_cap", value: 9 });
    const res = await post({ key: "queue_daily_cap", value: null });
    expect(JSON.parse(res.body).features[2]).toEqual(OFF_VIEW[2]);
  });

  it("refuses a value out of bounds naming the setting only", async () => {
    const res = await post({ key: "queue_daily_cap", value: 26 });
    expect([res.status, JSON.parse(res.body)]).toEqual([400, { error: "invalid:queue_daily_cap" }]);
  });

  it("turns sending applications on from the app (NS-319 slice 2)", async () => {
    const res = await post({ key: "apply_browser", value: true });
    expect([res.status, JSON.parse(res.body).features[3], saves]).toEqual([
      200,
      { key: "apply_browser", kind: "switch", on: true, setByYou: true },
      [["apply_browser", true]],
    ]);
  });

  it("sets how alike two jobs must be in hundredths, and refuses one off its scale (NS-319 slice 5)", async () => {
    const ok = await post({ key: "duplicate_threshold", value: 0.92 });
    const off = await post({ key: "duplicate_threshold", value: 0.3 });
    const view = JSON.parse(ok.body).features.find(
      (f: { key: string }) => f.key === "duplicate_threshold",
    );
    expect([ok.status, view, off.status, JSON.parse(off.body), saves]).toEqual([
      200,
      {
        key: "duplicate_threshold",
        kind: "share",
        value: 0.92,
        min: 0.5,
        max: 0.99,
        setByYou: true,
      },
      400,
      { error: "invalid:duplicate_threshold" },
      // The fake records every attempt; the store refuses 0.3 (off its 0.50–0.99 scale).
      [
        ["duplicate_threshold", 0.92],
        ["duplicate_threshold", 0.3],
      ],
    ]);
  });

  it("turns checking company job lists on from the app (NS-351)", async () => {
    const res = await post({ key: "board_poll", value: true });
    expect([res.status, JSON.parse(res.body).features[0], saves]).toEqual([
      200,
      { key: "board_poll", kind: "switch", on: true, setByYou: true },
      [["board_poll", true]],
    ]);
  });

  it("refuses a key that isn't a setting at all, and stores nothing", async () => {
    const res = await post({ key: "not_a_setting", value: true });
    expect(res.status).toBe(400);
    expect(saves).toEqual([]);
  });
});

const choose = (body: unknown, withCookie = true): Promise<Sent> =>
  send(server, {
    method: "POST",
    path: "/settings/features/preset",
    headers: { "content-type": "application/json", origin: WEB, ...(withCookie ? { cookie } : {}) },
    body: JSON.stringify(body),
  });

describe("choosing a preset (NS-351 slice 2)", () => {
  it("stores the preset's settings and answers them in effect, named by the preset", async () => {
    const res = await choose({ preset: "assisted" });
    const body = JSON.parse(res.body);
    expect([
      res.status,
      chosen,
      body.changed,
      body.preset,
      body.features.find((f: { key: string }) => f.key === "queue_daily_cap").value,
    ]).toEqual([200, ["assisted"], 8, "assisted", 10]);
  });

  it("reads custom once Paul changes one setting after choosing a preset", async () => {
    await choose({ preset: "observe" });
    const res = await post({ key: "queue_daily_cap", value: 7 });
    expect(JSON.parse(res.body).preset).toBe("custom");
  });

  it("names the preset on a plain read once it is in effect", async () => {
    await choose({ preset: "throughput" });
    expect(JSON.parse((await get()).body).preset).toBe("throughput");
  });

  it("refuses a preset it doesn't know and one without a session, choosing nothing", async () => {
    const unknown = await choose({ preset: "everything" });
    const signedOut = await choose({ preset: "observe" }, false);
    expect([unknown.status, signedOut.status, chosen]).toEqual([400, 401, []]);
  });

  it("answers 503 when the preset can't be stored", async () => {
    ports.choosePreset = async () => {
      throw new Error("database down");
    };
    const res = await choose({ preset: "observe" });
    expect([res.status, JSON.parse(res.body)]).toEqual([503, { error: "unavailable" }]);
  });
});

describe("the starting values (NS-398)", () => {
  it("reads every switch on when neither the app nor the settings file names it", async () => {
    ports.envText = { queue_daily_cap: "3" };
    const res = await get();
    const switches = (
      JSON.parse(res.body).features as { kind: string; key: string; on?: boolean }[]
    ).filter((f) => f.kind === "switch");
    expect([switches.length, switches.filter((f) => f.on !== true).map((f) => f.key)]).toEqual([
      10,
      [],
    ]);
  });

  // The worker refuses to start on a DISCOVERY_SEED other than on or off (NS-382); Settings must
  // never show such a typo as on (the gap PR #847 left for this ticket)
  it("reads a switch the settings file names with a typo as off, never as on", async () => {
    ports.envText = { queue_daily_cap: "3", discovery_seed: "yes" };
    const res = await get();
    const seed = (
      JSON.parse(res.body).features as { key: string; on?: boolean; setByYou?: boolean }[]
    ).find((f) => f.key === "discovery_seed");
    expect(seed?.on).toBe(false);
  });
});
