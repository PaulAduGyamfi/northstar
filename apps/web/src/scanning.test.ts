import { describe, expect, it } from "vitest";
import type { Loops } from "./loops";
import { scanningState } from "./scanning";

const loops: Loops = {
  loops: [
    {
      key: "board_poll",
      everyMinutes: 1,
      setting: { key: "board_poll", on: true },
      lastPass: { outcome: "ran", minutesAgo: 2 },
    },
    {
      key: "discovery_seed",
      everyMinutes: 1440,
      setting: { key: "discovery_seed", on: true },
      lastPass: { outcome: "ran", minutesAgo: 65 },
    },
  ],
};

describe("job scan status", () => {
  it("names the last checks without claiming a scan is happening right now", () => {
    expect(scanningState(loops)).toEqual({
      headline: "Looking for your next match",
      detail: "Watched boards checked 2 minutes ago. New companies checked 1 hour ago.",
      tone: "working",
    });
  });
  it("shows a failed check instead of a reassuring animation", () => {
    const [board, discovery] = loops.loops;
    if (!board || !discovery) throw new Error("missing scan fixtures");
    expect(
      scanningState({
        loops: [{ ...board, lastPass: { outcome: "failed", minutesAgo: 1 } }, discovery],
      }).tone,
    ).toBe("trouble");
  });
  it("warns when a running check has stopped reporting passes", () => {
    const [board, discovery] = loops.loops;
    if (!board || !discovery) throw new Error("missing scan fixtures");
    expect(
      scanningState({
        loops: [{ ...board, lastPass: { outcome: "ran", minutesAgo: 9 } }, discovery],
      }).tone,
    ).toBe("trouble");
  });
  it("shows when both finding loops are off", () => {
    expect(
      scanningState({
        loops: loops.loops.map((loop) => ({ ...loop, setting: { key: loop.key, on: false } })),
      }).tone,
    ).toBe("off");
  });
});
