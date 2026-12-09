import { describe, expect, it } from "vitest";
import { FEATURE_KEYS } from "./feature-settings.js";
import { isWorkerLoop, LOOP_SPECS, WORKER_LOOPS } from "./worker-loops.js";

describe("the worker's loop catalog (NS-351 slice 3)", () => {
  it("gives every loop a spec, and nothing else", () => {
    expect(Object.keys(LOOP_SPECS).sort()).toEqual([...WORKER_LOOPS].sort());
  });

  it("runs every loop at most once a minute and at least once a day", () => {
    const bad = WORKER_LOOPS.filter((loop) => {
      const m = LOOP_SPECS[loop].everyMinutes;
      return !Number.isInteger(m) || m < 1 || m > 1440;
    });
    expect(bad).toEqual([]);
  });

  it("names only feature settings that exist", () => {
    const named = WORKER_LOOPS.map((loop) => LOOP_SPECS[loop].setting).filter((s) => s !== null);
    expect(named.filter((s) => !(FEATURE_KEYS as readonly string[]).includes(s))).toEqual([]);
  });

  it("knows a loop's code and refuses anything else", () => {
    expect([isWorkerLoop("board_poll"), isWorkerLoop("boards"), isWorkerLoop("")]).toEqual([
      true,
      false,
      false,
    ]);
  });
});
