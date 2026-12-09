import { createServer, type Server } from "node:http";
import type { GrowthSettingsInput, GrowthTrackInput, GrowthTrackView } from "@northstar/db";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { ApiConfig } from "./config.js";
import { type GrowthTrackPorts, growthTrackEndpoints, newTrackKey } from "./growth-tracks.js";
import { createApi } from "./server.js";
import { createSessions } from "./sessions.js";
import { portOf, type Sent, send } from "./test/http.js";

// Building growth tracks in the app (NS-324 slice 1) over a real http server, with the database
// faked. Invented tracks only.
const HASH = "62af8704764faf8ea82fc61ce9c4c3908b6cb97d463a634e9e587d7c885db0ef"; // sha256("test-key")
const EXT_HASH = "2f50a0607c1fb6606c98272169b134502f7c188b1e17f3d1579320aa3e3fb6c4";
const WEB = "http://northstar.localhost:3100";
// A Thursday: this week starts 2026-11-23.
const NOW = new Date("2026-11-26T12:00:00Z");

const STORED: GrowthTrackView = {
  key: "cloud-cert",
  name: "Cloud certification",
  type: "cert",
  status: "active",
  priority: 4,
  target: "2027-02-01",
  untouchedDays: 7,
  next: { title: "Practice exam 1", minutes: 60 },
  goal: "Pass the associate exam",
  milestones: [{ title: "Exam booked", doneOn: null }],
  lastTouchedAt: null,
};

// The page's shape of a track: every field, nulls for what isn't given.
const pageTrack = (over: Record<string, unknown> = {}) => ({
  key: "cloud-cert",
  name: "Cloud certification",
  type: "cert",
  status: "active",
  priority: 4,
  target: "2027-02-01",
  untouchedDays: 7,
  next: { title: "Practice exam 1", minutes: 60 },
  goal: "Pass the associate exam",
  doneWhen: null,
  milestones: [{ title: "Exam booked", doneOn: null }],
  ...over,
});

let server: Server;
let cookie: string;
let saved: GrowthTrackInput[][];
let savedSettings: GrowthSettingsInput[];
let plans: string[];
let stored: GrowthTrackView[] | null;
let failWrites: boolean;
let everUsed: string[];

beforeEach(async () => {
  saved = [];
  savedSettings = [];
  plans = [];
  stored = [STORED];
  failWrites = false;
  everUsed = ["cloud-cert"];
  const ports: GrowthTrackPorts = {
    now: () => NOW,
    tracks: async () => (stored === null ? null : { version: 3, tracks: stored }),
    usedKeys: async () => everUsed,
    setTracks: async (tracks) => {
      if (failWrites) throw new Error("database down");
      saved.push(tracks);
      return { status: "set", version: 4, tracks: tracks.length };
    },
    settings: async () => savedSettings.at(-1) ?? null,
    setSettings: async (settings) => {
      savedSettings.push(settings);
    },
    savePlan: async (input) => {
      const already = plans.includes(input.weekStart);
      plans.push(input.weekStart);
      return {
        weekStart: input.weekStart,
        plan: input.plan,
        status: already ? "existing" : "planned",
      } as never;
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
      extensionTokenSha256: EXT_HASH,
      extra: growthTrackEndpoints(ports),
    }),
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

const SETTINGS = {
  weeklyMinutes: 300,
  wipLimit: 2,
  blockMinutes: 45,
  maintenanceMinutes: 20,
  minFocusSessions: 2,
};

describe("who may call them", () => {
  it("refuses each endpoint without a session with 401, storing nothing", async () => {
    expect([
      (await get("/growth/tracks", false)).status,
      (await post("/growth/tracks", { tracks: [pageTrack()] }, false)).status,
      (await post("/growth/settings", SETTINGS, false)).status,
      (await post("/growth/plan", {}, false)).status,
      (await post("/growth/tracks/add", { name: "Build proof for Go", type: "skill" }, false))
        .status,
    ]).toEqual([401, 401, 401, 401, 401]);
    expect([saved, savedSettings, plans]).toEqual([[], [], []]);
  });
});

describe("GET /growth/tracks", () => {
  it("gives every field of each track and Northstar's starting settings", async () => {
    const res = await get("/growth/tracks");
    expect(res.status).toBe(200);
    expect(JSON.parse(res.body)).toEqual({
      tracks: [pageTrack()],
      settings: {
        weeklyMinutes: 480,
        wipLimit: 3,
        blockMinutes: 60,
        maintenanceMinutes: 30,
        minFocusSessions: 2,
      },
      settingsStored: false,
    });
  });

  it("gives an empty list before the first save", async () => {
    stored = null;
    expect(JSON.parse((await get("/growth/tracks")).body).tracks).toEqual([]);
  });
});

describe("POST /growth/tracks", () => {
  it("stores the list the command's parser reads back, keeping keys", async () => {
    const res = await post("/growth/tracks", { tracks: [pageTrack()] });
    expect(res.status).toBe(200);
    expect(JSON.parse(res.body)).toEqual({ status: "set", tracks: 1 });
    expect(saved).toEqual([
      [
        {
          key: "cloud-cert",
          name: "Cloud certification",
          type: "cert",
          status: "active",
          priority: 4,
          target: "2027-02-01",
          untouchedDays: 7,
          next: { title: "Practice exam 1", minutes: 60 },
          goal: "Pass the associate exam",
          milestones: [{ title: "Exam booked", doneOn: null }],
        },
      ],
    ]);
  });

  it("gives a new track a unique key from its name", async () => {
    await post("/growth/tracks", {
      tracks: [
        pageTrack(),
        pageTrack({ key: null, name: "Cloud cert!", next: null, goal: null, milestones: [] }),
        pageTrack({ key: null, name: "Cloud cert", next: null, goal: null, milestones: [] }),
      ],
    });
    expect(saved[0]?.map((t) => t.key)).toEqual(["cloud-cert", "cloud-cert-2", "cloud-cert-3"]);
  });

  it("never gives a new track the key of one removed earlier, so it starts with no logged time", async () => {
    everUsed = ["cloud-cert", "old-app"];
    await post("/growth/tracks", {
      tracks: [pageTrack({ key: null, name: "Old app", next: null, goal: null, milestones: [] })],
    });
    expect(saved[0]?.map((t) => t.key)).toEqual(["old-app-2"]);
  });

  it("refuses what the command refuses, naming the track by its place only", async () => {
    const res = await post("/growth/tracks", {
      tracks: [pageTrack(), pageTrack({ key: "budget-app", name: "Budget app", priority: 9 })],
    });
    expect(res.status).toBe(400);
    expect(JSON.parse(res.body)).toEqual({ error: "invalid_track:2" });
    expect(saved).toEqual([]);
  });

  it("refuses a separator or a line break before the parser could read it as an option", async () => {
    for (const over of [
      { name: "Budget app | target 2030-01-01" },
      { goal: "Pass\nthe exam" },
      { milestones: [{ title: "Book | done 2026-01-01", doneOn: null }] },
    ]) {
      const res = await post("/growth/tracks", { tracks: [pageTrack(over)] });
      expect(JSON.parse(res.body)).toEqual({ error: "invalid_track:1" });
    }
    expect(saved).toEqual([]);
  });

  it("accepts the largest list the command's file allows, well over the usual body limit", async () => {
    const full = Array.from({ length: 50 }, (_, i) =>
      pageTrack({
        key: `track-${i}`,
        name: `Track ${i} `.padEnd(120, "n"),
        next: { title: "s".repeat(200), minutes: 60 },
        goal: "g".repeat(300),
        doneWhen: "d".repeat(300),
        milestones: Array.from({ length: 20 }, () => ({ title: "m".repeat(200), doneOn: null })),
      }),
    );
    const res = await post("/growth/tracks", { tracks: full });
    expect([res.status, JSON.parse(res.body)]).toEqual([200, { status: "set", tracks: 50 }]);
  });

  it("refuses the same key twice", async () => {
    const res = await post("/growth/tracks", { tracks: [pageTrack(), pageTrack()] });
    expect(JSON.parse(res.body)).toEqual({ error: "invalid_track:2" });
  });

  it("refuses an empty list, as the command refuses an empty file", async () => {
    const res = await post("/growth/tracks", { tracks: [] });
    expect(res.status).toBe(400);
    expect(saved).toEqual([]);
  });

  it("says unavailable, never the database's words, when the write fails", async () => {
    failWrites = true;
    const res = await post("/growth/tracks", { tracks: [pageTrack()] });
    expect([res.status, JSON.parse(res.body)]).toEqual([503, { error: "unavailable" }]);
  });
});

describe("POST /growth/tracks/add", () => {
  it("adds one planned track with a fresh key at the end, keeping the others as they were", async () => {
    everUsed = ["cloud-cert", "build-proof-for-kubernetes"];
    const res = await post("/growth/tracks/add", {
      name: "Build proof for Kubernetes",
      type: "skill",
    });
    expect([res.status, JSON.parse(res.body)]).toEqual([200, { status: "added" }]);
    expect(saved).toHaveLength(1);
    const [kept, added] = saved[0] ?? [];
    // Every field of the stored track comes back as it was, through the file's own parser.
    expect(kept).toEqual({
      key: "cloud-cert",
      name: "Cloud certification",
      type: "cert",
      status: "active",
      priority: 4,
      target: "2027-02-01",
      untouchedDays: 7,
      next: { title: "Practice exam 1", minutes: 60 },
      goal: "Pass the associate exam",
      milestones: [{ title: "Exam booked", doneOn: null }],
    });
    expect(added).toMatchObject({
      key: "build-proof-for-kubernetes-2",
      name: "Build proof for Kubernetes",
      type: "skill",
      status: "backlogged",
      priority: 3,
      target: null,
      untouchedDays: 7,
      next: null,
    });
  });

  it("adds the first track before any list was stored", async () => {
    stored = null;
    everUsed = [];
    const res = await post("/growth/tracks/add", {
      name: "Build proof for Architecture",
      type: "project",
    });
    expect(res.status).toBe(200);
    expect(saved[0]?.map((t) => t.key)).toEqual(["build-proof-for-architecture"]);
  });

  it("stores nothing for a name already on the list, case and spacing aside", async () => {
    const res = await post("/growth/tracks/add", {
      name: "  cloud   CERTIFICATION ",
      type: "skill",
    });
    expect([res.status, JSON.parse(res.body)]).toEqual([200, { status: "already" }]);
    expect(saved).toEqual([]);
  });

  it("refuses a name the tracks file would refuse, storing nothing and never repeating it", async () => {
    const res = await post("/growth/tracks/add", { name: "Go | done", type: "skill" });
    expect([res.status, JSON.parse(res.body)]).toEqual([400, { error: "invalid_track" }]);
    expect(saved).toEqual([]);
  });

  it("refuses a 51st track, the file's limit", async () => {
    stored = Array.from({ length: 50 }, (_, i) => ({
      ...STORED,
      key: `t-${i}`,
      name: `Track ${i}`,
    }));
    const res = await post("/growth/tracks/add", { name: "Build proof for Go", type: "skill" });
    expect([res.status, JSON.parse(res.body)]).toEqual([400, { error: "too_many" }]);
    expect(saved).toEqual([]);
  });

  it("refuses an empty name or a type the file doesn't know", async () => {
    expect((await post("/growth/tracks/add", { name: "", type: "skill" })).status).toBe(400);
    expect((await post("/growth/tracks/add", { name: "Go", type: "hobby" })).status).toBe(400);
    expect(saved).toEqual([]);
  });

  it("says unavailable, never the database's words, when the write fails", async () => {
    failWrites = true;
    const res = await post("/growth/tracks/add", { name: "Build proof for Go", type: "skill" });
    expect([res.status, JSON.parse(res.body)]).toEqual([503, { error: "unavailable" }]);
  });
});

describe("POST /growth/settings", () => {
  it("stores settings the command accepts", async () => {
    const res = await post("/growth/settings", SETTINGS);
    expect([res.status, savedSettings]).toEqual([200, [SETTINGS]]);
  });

  it("refuses a value out of range by its field's name only", async () => {
    const res = await post("/growth/settings", { ...SETTINGS, wipLimit: 50 });
    expect([res.status, JSON.parse(res.body)]).toEqual([400, { error: "invalid:wipLimit" }]);
    expect(savedSettings).toEqual([]);
  });
});

describe("POST /growth/plan", () => {
  it("plans this week once, then says it is already planned", async () => {
    const first = await post("/growth/plan", {});
    const second = await post("/growth/plan", {});
    expect(JSON.parse(first.body)).toEqual({ status: "planned", weekStart: "2026-11-23" });
    expect(JSON.parse(second.body)).toEqual({ status: "already", weekStart: "2026-11-23" });
  });

  it("says there is nothing to plan before any tracks", async () => {
    stored = null;
    const res = await post("/growth/plan", {});
    expect([res.status, JSON.parse(res.body)]).toEqual([409, { error: "no_tracks" }]);
    expect(plans).toEqual([]);
  });
});

describe("newTrackKey", () => {
  it("makes a key the file accepts from any name", () => {
    expect(newTrackKey("Learn Rust (again)", new Set())).toBe("learn-rust-again");
    expect(newTrackKey("日本語", new Set())).toBe("track");
    expect(newTrackKey("日本語", new Set(["track"]))).toBe("track-2");
    expect(newTrackKey("x".repeat(80), new Set()).length).toBeLessThanOrEqual(40);
  });
});
