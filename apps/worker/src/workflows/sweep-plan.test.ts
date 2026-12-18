import { describe, expect, it } from "vitest";
import {
  discoverySeedFailureKey,
  failureKey,
  googleReadsFailureKey,
  googleReadsRefusedKey,
  googleReadsUnreadableKey,
  planSweep,
  prepPlanFailureKey,
  providerPollFailureKey,
  relayFailureKey,
} from "./sweep-plan.js";

const A = "00000000-0000-4000-8000-0000000000a1";
const B = "00000000-0000-4000-8000-0000000000b1";

describe("planSweep", () => {
  it("sweeps each candidate once, every 5 minutes by default", () => {
    expect(planSweep({ candidateIds: [A, B, A] })).toEqual({
      ok: true,
      candidateIds: [A, B],
      minutes: 5,
    });
  });

  it("refuses a candidate id that isn't a uuid before any pass", () => {
    expect(planSweep({ candidateIds: [A, "nope"] })).toEqual({
      ok: false,
      problem: "candidate 1 is not a uuid",
    });
  });

  it("refuses an empty candidate list", () => {
    expect(planSweep({ candidateIds: [] })).toEqual({ ok: false, problem: "no candidates" });
  });

  it.each([0, -5, 1.5, Number.NaN, 1441])(
    "refuses an interval of %s minutes",
    (intervalMinutes) => {
      expect(planSweep({ candidateIds: [A], intervalMinutes })).toEqual({
        ok: false,
        problem: "intervalMinutes must be a whole number from 1 to 1440",
      });
    },
  );
});

describe("planSweep for the relay", () => {
  it("uses the default it is given when the input names no interval", () => {
    expect(planSweep({ candidateIds: [A] }, 1)).toEqual({
      ok: true,
      candidateIds: [A],
      minutes: 1,
    });
  });
});

describe("relayFailureKey", () => {
  it("names a failed relay pass by its workflow run only, so a lasting failure writes one letter a run", () => {
    expect(relayFailureKey("0f1e2d3c-4b5a-4968-8776-655443322110")).toBe(
      "signal_relay:0f1e2d3c-4b5a-4968-8776-655443322110",
    );
  });
});

describe("failureKey", () => {
  it("names a failed pass by its workflow run and pass number", () => {
    expect(failureKey("0f1e2d3c-4b5a-4968-8776-655443322110", 7)).toBe(
      "stale_sweep:0f1e2d3c-4b5a-4968-8776-655443322110:7",
    );
  });
});

describe("the Google reads letters' keys (NS-357)", () => {
  it("keeps a refused read apart from a failed pass and an unreadable grant, one of each a run", () => {
    expect([
      googleReadsFailureKey("inbox", "run-1"),
      googleReadsUnreadableKey("inbox", "run-1"),
      googleReadsRefusedKey("inbox", "run-1"),
    ]).toEqual([
      "google_reads:inbox:run-1",
      "google_reads:inbox:run-1:unreadable",
      "google_reads:inbox:run-1:refused",
    ]);
  });
});

describe("prepPlanFailureKey (NS-355 slice 2)", () => {
  it("names one letter per run, in the shape the letter activity accepts", () => {
    const key = prepPlanFailureKey("0f1e2d3c-4b5a-4968-8776-655443322110");
    expect([key, /^prep_plan:[A-Za-z0-9-]+$/.test(key)]).toEqual([
      "prep_plan:0f1e2d3c-4b5a-4968-8776-655443322110",
      true,
    ]);
  });
});

describe("discoverySeedFailureKey (NS-382)", () => {
  it("names one letter per daily pass, so a later failure in the same run is never dropped", () => {
    const run = "0f1e2d3c-4b5a-4968-8776-655443322110";
    expect([discoverySeedFailureKey(run, 0), discoverySeedFailureKey(run, 1)]).toEqual([
      `discovery_seed:${run}:0`,
      `discovery_seed:${run}:1`,
    ]);
  });
});

describe("providerPollFailureKey (NS-527)", () => {
  it("names one letter per pass, so a later failure in the same weeks-long run is never dropped", () => {
    const run = "0f1e2d3c-4b5a-4968-8776-655443322110";
    expect([providerPollFailureKey(run, 0), providerPollFailureKey(run, 1)]).toEqual([
      `provider_poll:${run}:0`,
      `provider_poll:${run}:1`,
    ]);
  });
});
