import { createServer, type Server } from "node:http";
import {
  PREFERENCE_DEFAULTS,
  type Preferences,
  type PreferenceValues,
  type SavePreferencesResult,
} from "@northstar/db";
import { trace } from "@opentelemetry/api";
import {
  BasicTracerProvider,
  InMemorySpanExporter,
  SimpleSpanProcessor,
} from "@opentelemetry/sdk-trace-base";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { ApiConfig } from "./config.js";
import { applyPage, type JobPreferencePorts, jobPreferenceEndpoints } from "./job-preferences.js";
import { createApi } from "./server.js";
import { createSessions } from "./sessions.js";
import { portOf, type Sent, send } from "./test/http.js";

// "What jobs you want" on Settings (NS-298 slice 2) over a real http server, with the database
// and scoring faked. Synthetic preferences only.
const HASH = "62af8704764faf8ea82fc61ce9c4c3908b6cb97d463a634e9e587d7c885db0ef"; // sha256("test-key")
const WEB = "http://northstar.localhost:3100";

// What the page sends for a typical search.
const FORM = {
  titles: ["Backend Engineer", "Platform Engineer"],
  seniority: ["Senior"],
  locations: ["Berlin"],
  remote: ["remote", "hybrid"],
  dealbreakers: ["crypto"],
  compFloor: "90000",
  compTarget: "120000",
  currency: "eur",
};

let server: Server;
let cookie: string;
let saves: PreferenceValues[];
let rescores: number;
let ports: JobPreferencePorts;

beforeEach(async () => {
  saves = [];
  rescores = 0;
  let stored: Preferences | null = null;
  ports = {
    read: async () => stored,
    save: async (values): Promise<SavePreferencesResult> => {
      saves.push(values);
      const before = stored;
      const base = before ?? PREFERENCE_DEFAULTS;
      if (
        JSON.stringify({ ...base, id: "", version: 0 }) ===
          JSON.stringify({ ...values, id: "", version: 0 }) &&
        before
      )
        return { status: "unchanged", current: before };
      stored = { ...values, id: `pref-${saves.length}`, version: saves.length };
      return { status: "saved", previous: before, current: stored, changed: ["titles"] };
    },
    rescore: async () => {
      rescores += 1;
      return 12;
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
      extra: jobPreferenceEndpoints({
        read: () => ports.read(),
        save: (v) => ports.save(v),
        rescore: (p) => ports.rescore(p),
      }),
    }),
  );
});

afterEach(async () => {
  await new Promise<void>((done) => server.close(() => done()));
});

const get = (withCookie = true): Promise<Sent> =>
  send(server, { method: "GET", path: "/settings/jobs", headers: withCookie ? { cookie } : {} });

const post = (body: unknown, withCookie = true): Promise<Sent> =>
  send(server, {
    method: "POST",
    path: "/settings/jobs",
    headers: { "content-type": "application/json", origin: WEB, ...(withCookie ? { cookie } : {}) },
    body: JSON.stringify(body),
  });

describe("who may call them (NS-298)", () => {
  it("refuses a request without a session with 401, and stores nothing", async () => {
    const read = await get(false);
    const write = await post(FORM, false);
    expect([read.status, write.status, saves, rescores]).toEqual([401, 401, [], 0]);
  });
});

describe("reading what jobs Paul wants (NS-298)", () => {
  it("answers the starting values, marked not set, before any are saved", async () => {
    const res = await get();
    expect([res.status, JSON.parse(res.body)]).toEqual([
      200,
      {
        set: false,
        values: {
          titles: [],
          seniority: [],
          locations: [],
          remote: [],
          dealbreakers: [],
          compFloor: null,
          compTarget: null,
          currency: "USD",
        },
      },
    ]);
  });

  it("answers 503 when they can't be read", async () => {
    ports.read = async () => {
      throw new Error("database down");
    };
    const res = await get();
    expect([res.status, JSON.parse(res.body)]).toEqual([503, { error: "unavailable" }]);
  });
});

describe("saving what jobs Paul wants (NS-298)", () => {
  it("stores the checked values, keeps the score thresholds, and re-scores every job", async () => {
    const res = await post(FORM);
    expect([res.status, JSON.parse(res.body), saves, rescores]).toEqual([
      200,
      { saved: true, rescored: 12 },
      [
        {
          titles: ["Backend Engineer", "Platform Engineer"],
          seniority: ["Senior"],
          locations: ["Berlin"],
          remote: ["remote", "hybrid"],
          dealbreakers: ["crypto"],
          compFloor: 90000,
          compTarget: 120000,
          currency: "EUR",
          queueAt: 80,
          suggestAt: 60,
        },
      ],
      1,
    ]);
  });

  it("reads the saved values back, marked set", async () => {
    await post(FORM);
    const body = JSON.parse((await get()).body);
    expect([body.set, body.values.titles, body.values.compFloor]).toEqual([
      true,
      ["Backend Engineer", "Platform Engineer"],
      90000,
    ]);
  });

  it("says nothing changed, and re-scores nothing, when the values are already saved", async () => {
    await post(FORM);
    const again = await post(FORM);
    expect([JSON.parse(again.body), rescores]).toEqual([{ saved: false, rescored: null }, 1]);
  });

  it("names every refused field, in the page's order, and stores nothing", async () => {
    const res = await post({
      ...FORM,
      titles: Array.from({ length: 51 }, (_, i) => `Title ${i}`),
      compFloor: "about 90k",
      currency: "euros",
    });
    expect([res.status, res.body, saves]).toEqual([
      400,
      JSON.stringify({ error: "invalid:titles,currency,compFloor" }),
      [],
    ]);
  });

  it("refuses a lowest pay above the pay aimed for, naming the pay aimed for", async () => {
    const res = await post({ ...FORM, compFloor: "150000", compTarget: "120000" });
    expect([res.status, res.body]).toEqual([400, JSON.stringify({ error: "invalid:compTarget" })]);
  });

  it("refuses a place to work that isn't remote, hybrid or in the office", async () => {
    const res = await post({ ...FORM, remote: ["moon"] });
    expect([res.status, saves]).toEqual([400, []]);
  });

  it("still says it saved when re-scoring fails, with no count", async () => {
    ports.rescore = async () => {
      throw new Error("scoring broke");
    };
    const res = await post(FORM);
    expect(JSON.parse(res.body)).toEqual({ saved: true, rescored: null });
  });

  it("puts the failed re-score's error class, never its message, on the span", async () => {
    const exporter = new InMemorySpanExporter();
    trace.setGlobalTracerProvider(
      new BasicTracerProvider({ spanProcessors: [new SimpleSpanProcessor(exporter)] }),
    );
    try {
      ports.rescore = async () => {
        throw new TypeError("connection to db-host refused");
      };
      await post(FORM);
      const span = exporter.getFinishedSpans().at(-1);
      expect(span?.attributes["northstar.settings_jobs.rescore_error"]).toBe("TypeError");
    } finally {
      trace.disable();
    }
  });

  it("stores and reads a comma-bearing place as one literal choice", async () => {
    const res = await post({
      ...FORM,
      locations: ["Portland, OR", "Portland, ME"],
      titles: ["Nurse, Emergency Department"],
    });
    expect(res.status).toBe(200);
    expect(saves[0]?.locations).toEqual(["Portland, OR", "Portland, ME"]);
    const saved = JSON.parse((await get()).body);
    expect(saved.values.locations).toEqual(["Portland, OR", "Portland, ME"]);
    expect(saved.values.titles).toEqual(["Nurse, Emergency Department"]);
  });

  it("rejects control characters in array choices without saving any field", async () => {
    const res = await post({ ...FORM, locations: ["Berlin\nGermany"] });
    expect([res.status, saves]).toEqual([400, []]);
  });

  it("refuses a line of only a dash, rather than clearing the whole list", async () => {
    const res = await post({ ...FORM, titles: ["Backend Engineer", "-"] });
    expect([res.status, res.body, saves]).toEqual([
      400,
      JSON.stringify({ error: "invalid:titles" }),
      [],
    ]);
  });

  it("answers 503 when the change can't be stored", async () => {
    ports.save = async () => {
      throw new Error("database down");
    };
    const res = await post(FORM);
    expect([res.status, JSON.parse(res.body)]).toEqual([503, { error: "unavailable" }]);
  });
});

describe("applyPage (NS-298)", () => {
  const current: PreferenceValues = {
    ...PREFERENCE_DEFAULTS,
    titles: ["Old Title"],
    compFloor: 50000,
    compTarget: 60000,
    queueAt: 85,
  };

  it("clears a list left empty, and a pay left empty", () => {
    const r = applyPage(current, { ...FORM, titles: ["  ", ""], compFloor: "", compTarget: "" });
    expect(r.ok && [r.values.titles, r.values.compFloor, r.values.compTarget]).toEqual([
      [],
      null,
      null,
    ]);
  });

  it("lets the lowest pay rise above the old pay aimed for, when both change together", () => {
    const r = applyPage(current, { ...FORM, compFloor: "100000", compTarget: "130000" });
    expect(r.ok && [r.values.compFloor, r.values.compTarget]).toEqual([100000, 130000]);
  });

  it("keeps the score thresholds the page doesn't show", () => {
    const r = applyPage(current, FORM);
    expect(r.ok && [r.values.queueAt, r.values.suggestAt]).toEqual([85, 60]);
  });
});
