import { CandidateId, ok } from "@northstar/domain";
import type { SeedResult } from "@northstar/sources";
import { ApplicationFailure } from "@temporalio/common";
import { describe, expect, it } from "vitest";
import {
  createDiscoverySeedActivities,
  type DiscoverySeedPorts,
  discoverySeedLetter,
} from "./discovery-seed.js";

// The worker's daily discovery pass (NS-382) on fakes: no database, network or Temporal.

const CANDIDATE = "00000000-0000-4000-8000-0000000000c1";
const DONE: SeedResult = {
  status: "done",
  summary: {
    crawl: "CC-MAIN-2026-49",
    found: 40,
    known: 10,
    checked: 30,
    kept: 4,
    added: 4,
    failed: 2,
    left: 0,
    skipped: 1,
    patternsStopped: 0,
    capped: false,
    pausedMidRun: false,
  },
};

function fakes(options: {
  on?: boolean;
  result?: SeedResult;
  fail?: boolean;
  failSetting?: boolean;
}) {
  const calls: string[] = [];
  const letters: string[] = [];
  const ports: DiscoverySeedPorts = {
    isOn: async () => {
      if (options.failSetting) throw new TypeError("connect refused db.example.com:5432");
      return options.on !== false;
    },
    seed: async () => {
      calls.push("seed");
      // A connection error's message could name the host: only the class may leave the activity.
      if (options.fail) throw new TypeError("connect refused db.example.com:5432");
      return options.result ?? DONE;
    },
    beat: () => {
      calls.push("beat");
    },
    recordLetter: async ({ key }) => {
      letters.push(key);
      return ok({ status: "recorded", deadLetterId: "00000000-0000-4000-8000-0000000000d1" });
    },
  };
  return { activities: createDiscoverySeedActivities(ports), calls, letters };
}

describe("seedFromIndex (NS-382)", () => {
  it("seeds boards once and answers counts only while the setting is on", async () => {
    const { activities, calls } = fakes({});
    expect([await activities.seedFromIndex({ candidateId: CANDIDATE }), calls]).toEqual([
      {
        on: true,
        status: "done",
        found: 40,
        checked: 30,
        kept: 4,
        added: 4,
        failed: 2,
        capped: false,
      },
      ["beat", "seed"],
    ]);
  });

  it("reads nothing while another pass for the same candidate is still running", async () => {
    let release: () => void = () => {};
    const gate = new Promise<void>((done) => {
      release = done;
    });
    const calls: string[] = [];
    const activities = createDiscoverySeedActivities({
      isOn: async () => true,
      seed: async () => {
        calls.push("seed");
        await gate;
        return DONE;
      },
      beat: () => {},
      recordLetter: async () =>
        ok({ status: "recorded", deadLetterId: "00000000-0000-4000-8000-0000000000d1" }),
    });
    const first = activities.seedFromIndex({ candidateId: CANDIDATE });
    const second = await activities.seedFromIndex({ candidateId: CANDIDATE });
    release();
    await first;
    expect([second, calls]).toEqual([{ on: true, busy: true }, ["seed"]]);
  });

  it("reads nothing at all while Paul's setting is off", async () => {
    const { activities, calls } = fakes({ on: false });
    expect([await activities.seedFromIndex({ candidateId: CANDIDATE }), calls]).toEqual([
      { on: false },
      [],
    ]);
  });

  it("answers paused when the discovery switch held seeding back", async () => {
    const { activities } = fakes({ result: { status: "paused" } });
    expect(await activities.seedFromIndex({ candidateId: CANDIDATE })).toEqual({
      on: true,
      status: "paused",
    });
  });

  it("fails the attempt with the error's class only when seeding throws", async () => {
    const { activities } = fakes({ fail: true });
    const error = await activities.seedFromIndex({ candidateId: CANDIDATE }).catch((e) => e);
    expect([
      error instanceof ApplicationFailure,
      (error as ApplicationFailure).message,
      (error as ApplicationFailure).type,
      (error as ApplicationFailure).nonRetryable,
    ]).toEqual([true, "TypeError", "DiscoverySeedFailed", false]);
  });

  it("fails the attempt rather than seed when the setting can't be read", async () => {
    const { activities, calls } = fakes({ failSetting: true });
    const error = await activities.seedFromIndex({ candidateId: CANDIDATE }).catch((e) => e);
    expect([(error as ApplicationFailure).message, calls]).toEqual(["TypeError", []]);
  });

  it("refuses an id that isn't a uuid without retrying", async () => {
    const { activities } = fakes({});
    const error = await activities.seedFromIndex({ candidateId: "nope" }).catch((e) => e);
    expect([
      (error as ApplicationFailure).type,
      (error as ApplicationFailure).nonRetryable,
    ]).toEqual(["InvalidInput", true]);
  });

  it("records one letter for a pass that failed every attempt", async () => {
    const { activities, letters } = fakes({});
    await activities.recordDiscoverySeedFailure({
      candidateId: CANDIDATE,
      key: "discovery_seed:run-1",
    });
    expect(letters).toEqual(["discovery_seed:run-1"]);
  });

  it("files its letter as jobs.discover on the candidate", () => {
    const id = CandidateId.parse(CANDIDATE);
    expect(discoverySeedLetter(id, "discovery_seed:run-1")).toEqual({
      candidateId: id,
      kind: "jobs.discover",
      subject: `candidate:${CANDIDATE}`,
      reasonCode: "discover_pass_failed",
      attempts: 3,
      idempotencyKey: "discovery_seed:run-1",
    });
  });
});
