import type { LoopOutcome, WorkerLoop } from "@northstar/domain";
import { describe, expect, it } from "vitest";
import { recordingLoopPasses } from "./loop-pass.js";

const ID = "00000000-0000-4000-8000-000000000001";

function harness(activities: Record<string, unknown>, recordFails = false) {
  const recorded: [string, WorkerLoop, LoopOutcome][] = [];
  const errors: string[] = [];
  const wrapped = recordingLoopPasses(
    activities,
    async (candidateId, loop, outcome) => {
      if (recordFails) throw new TypeError("down");
      recorded.push([candidateId, loop, outcome]);
    },
    (errorClass) => errors.push(errorClass),
  );
  return { wrapped, recorded, errors };
}

describe("recordingLoopPasses (NS-351 slice 3)", () => {
  it("records a board poll pass as ran, or off while its setting is off", async () => {
    let on = true;
    const { wrapped, recorded } = harness({
      pollBoards: async () => (on ? { on: true, boards: 1, added: 0 } : { on: false }),
    });
    const call = wrapped.pollBoards as (a: { candidateId: string }) => Promise<unknown>;
    await call({ candidateId: ID });
    on = false;
    await call({ candidateId: ID });
    expect(recorded).toEqual([
      [ID, "board_poll", "ran"],
      [ID, "board_poll", "off"],
    ]);
  });

  it("records a discovery pass as ran only when it read the index, off while off, paused or without titles, and failed when the index didn't answer", async () => {
    const results: unknown[] = [
      {
        on: true,
        status: "done",
        found: 1,
        checked: 1,
        kept: 0,
        added: 0,
        failed: 0,
        capped: false,
      },
      { on: false },
      { on: true, status: "paused" },
      { on: true, status: "no_titles" },
      { on: true, status: "index_unavailable" },
      { on: true, busy: true },
    ];
    const { wrapped, recorded } = harness({ seedFromIndex: async () => results.shift() });
    const call = wrapped.seedFromIndex as (a: { candidateId: string }) => Promise<unknown>;
    for (let i = 0; i < 6; i++) await call({ candidateId: ID });
    expect(recorded).toEqual([
      [ID, "discovery_seed", "ran"],
      [ID, "discovery_seed", "off"],
      [ID, "discovery_seed", "off"],
      [ID, "discovery_seed", "off"],
      [ID, "discovery_seed", "failed"],
      [ID, "discovery_seed", "ran"],
    ]);
  });

  it("returns the pass's own result unchanged", async () => {
    const { wrapped } = harness({ startPipelines: async () => ({ on: false }) });
    const call = wrapped.startPipelines as (a: { candidateId: string }) => Promise<unknown>;
    expect(await call({ candidateId: ID })).toEqual({ on: false });
  });

  it("records a pass that throws as failed and throws the same error", async () => {
    const boom = new Error("relay down");
    const { wrapped, recorded } = harness({
      relayPackageDecisions: async () => {
        throw boom;
      },
    });
    const call = wrapped.relayPackageDecisions as (a: { candidateId: string }) => Promise<unknown>;
    await expect(call({ candidateId: ID })).rejects.toBe(boom);
    expect(recorded).toEqual([[ID, "decision_relay", "failed"]]);
  });

  it("names each Google read by its kind, and reads one that asked nothing as off", async () => {
    const { wrapped, recorded } = harness({
      readGoogle: async (args: { what: string }) =>
        args.what === "inbox" ? { ran: true } : { ran: false, why: "not_connected" },
    });
    const call = wrapped.readGoogle as (a: {
      candidateId: string;
      what: string;
    }) => Promise<unknown>;
    await call({ candidateId: ID, what: "inbox" });
    await call({ candidateId: ID, what: "interviews" });
    expect(recorded).toEqual([
      [ID, "google_inbox", "ran"],
      [ID, "google_interviews", "off"],
    ]);
  });

  it("records a starter pass as ran, or off while the job pipeline is off", async () => {
    let on = true;
    const { wrapped, recorded } = harness({
      startPipelines: async () => (on ? { on: true } : { on: false }),
    });
    const call = wrapped.startPipelines as (a: { candidateId: string }) => Promise<unknown>;
    await call({ candidateId: ID });
    on = false;
    await call({ candidateId: ID });
    expect(recorded).toEqual([
      [ID, "job_pipeline", "ran"],
      [ID, "job_pipeline", "off"],
    ]);
  });

  it("records a relay pass that returns as ran", async () => {
    const { wrapped, recorded } = harness({
      relayPackageDecisions: async () => ({ signalled: 0, skipped: 0, failed: 0 }),
    });
    await (wrapped.relayPackageDecisions as (a: { candidateId: string }) => Promise<unknown>)({
      candidateId: ID,
    });
    expect(recorded).toEqual([[ID, "decision_relay", "ran"]]);
  });

  it("reads a Google read that asked nothing on purpose as off, and one that hit a problem as failed", async () => {
    const whys = [
      "not_set_up",
      "paused",
      "not_connected",
      "busy",
      "broken",
      "unreadable",
      "unavailable",
      "held_back",
    ];
    let next = 0;
    const { wrapped, recorded } = harness({
      readGoogle: async () => ({ ran: false, why: whys[next++] }),
    });
    const call = wrapped.readGoogle as (a: {
      candidateId: string;
      what: string;
    }) => Promise<unknown>;
    for (const _ of whys) await call({ candidateId: ID, what: "inbox" });
    expect(recorded.map((r) => r[2])).toEqual([
      "off",
      "off",
      "off",
      "ran",
      "failed",
      "failed",
      "failed",
      "failed",
    ]);
  });

  it("reads a Google read whose inbox steps stopped partway as failed, and one only held back as ran (NS-375)", async () => {
    const results = [
      { ran: true, stopped: ["poll"] },
      { ran: true, heldBack: ["classify"] },
    ];
    let next = 0;
    const { wrapped, recorded } = harness({ readGoogle: async () => results[next++] });
    const call = wrapped.readGoogle as (a: {
      candidateId: string;
      what: string;
    }) => Promise<unknown>;
    for (const _ of results) await call({ candidateId: ID, what: "inbox" });
    expect(recorded.map((r) => r[2])).toEqual(["failed", "ran"]);
  });

  it("reads a notifier pass with push switched off as off", async () => {
    const { wrapped, recorded } = harness({
      notifyHandoffs: async () => ({
        notified: 0,
        undelivered: 0,
        unknown: 0,
        idle: "switched_off",
      }),
    });
    await (wrapped.notifyHandoffs as (a: { candidateId: string }) => Promise<unknown>)({
      candidateId: ID,
    });
    expect(recorded).toEqual([[ID, "notify", "off"]]);
  });

  it("reads a prep pass that isn't set up as off", async () => {
    const { wrapped, recorded } = harness({
      planPrep: async () => ({ ran: false, why: "not_set_up" }),
    });
    await (wrapped.planPrep as (a: { candidateId: string }) => Promise<unknown>)({
      candidateId: ID,
    });
    expect(recorded).toEqual([[ID, "prep_plan", "off"]]);
  });

  it("never fails a pass when its record can't be stored, and logs the error's class", async () => {
    const { wrapped, errors } = harness({ sweepStaleClaims: async () => ({ closed: 2 }) }, true);
    const result = await (
      wrapped.sweepStaleClaims as (a: { candidateId: string }) => Promise<unknown>
    )({ candidateId: ID });
    expect([result, errors]).toEqual([{ closed: 2 }, ["TypeError"]]);
  });

  it("gives up a record that hangs, returning the pass's own result and logging RecordTimedOut", async () => {
    const errors: string[] = [];
    const wrapped = recordingLoopPasses(
      { sweepStaleClaims: async () => ({ closed: 1 }) },
      () => new Promise<void>(() => {}),
      (errorClass) => errors.push(errorClass),
      10,
    );
    const result = await (
      wrapped.sweepStaleClaims as (a: { candidateId: string }) => Promise<unknown>
    )({ candidateId: ID });
    expect([result, errors]).toEqual([{ closed: 1 }, ["RecordTimedOut"]]);
  });

  it("keeps the activity's own error when its arguments can't name a loop", async () => {
    const boom = new Error("no args");
    const { wrapped, errors } = harness({
      readGoogle: async () => {
        throw boom;
      },
    });
    const call = wrapped.readGoogle as (a: unknown) => Promise<unknown>;
    await expect(call(undefined)).rejects.toBe(boom);
    expect(errors).toEqual(["TypeError"]);
  });

  it("leaves every other activity as it is", async () => {
    const other = async () => "same";
    const { wrapped } = harness({ recordSweepFailure: other });
    expect(wrapped.recordSweepFailure).toBe(other);
  });
});
