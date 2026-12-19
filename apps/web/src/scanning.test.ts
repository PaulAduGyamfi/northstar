import { describe, expect, it } from "vitest";
import type { Loops } from "./loops";
import { radarCompanies, scanMessage, scanningState, scanPhase } from "./scanning";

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

describe("Jobs radar", () => {
  it("dates actual board reads compactly and never masks a failed or disabled check", () => {
    const read = { ...loops, lastBoardScan: "2026-02-20T17:15:23.000Z" };
    const at = Date.parse(read.lastBoardScan);
    const message = (minutes: number, source: Loops = read) =>
      scanMessage("idle", source, "UTC", undefined, at + minutes * 60000).detail;
    expect(message(0)).toBe("Scanned just now");
    expect(message(7)).toBe("Scanned 7m ago");
    expect(message(65)).toBe("Scanned 1h ago");
    expect(message(2890)).toBe("Scanned 2d ago");
    expect(message(-1)).not.toContain("ago");
    expect(message(7, { ...read, lastBoardScan: null })).toContain("No successful");
    expect(
      message(7, {
        ...read,
        loops: loops.loops.map((l) => ({ ...l, lastPass: { outcome: "failed", minutesAgo: 1 } })),
      }),
    ).toContain("failed");
  });

  it("shows the successful board read even when the latest worker pass was just now", () => {
    const recent = {
      loops: loops.loops.map((l) => ({ ...l, lastPass: { outcome: "ran", minutesAgo: 0 } })),
    };
    const read = { ...recent, lastBoardScan: "2026-02-20T17:15:23.000Z" };
    expect(scanMessage("idle", read, "America/New_York").detail).toContain("12:15:23");
    expect(scanningState(read).detail).toContain("17:15:23");
    expect(scanMessage("idle", { ...recent, lastBoardScan: null }).detail).toContain(
      "No successful",
    );
  });

  it("only sweeps for a confirmed scan, never for a previous check", () => {
    for (const phase of [
      "idle",
      "starting",
      "done",
      "busy",
      "nothing_due",
      "failed",
      "unavailable",
    ] as const) {
      expect(scanMessage(phase, loops).running).toBe(false);
    }
    expect(scanMessage("running", loops)).toMatchObject({
      running: true,
      headline: "Scanning job boards",
      detail: "New matches will appear below.",
    });
    expect(scanMessage("done", loops)).toMatchObject({
      headline: "Scan complete",
      detail: "Checked 2 minutes ago",
    });
  });
  it("preserves warning and retry states and doesn't invent a check time", () => {
    expect(scanMessage("done", null).headline).toBe("Checking scan status");
    expect(
      scanMessage("idle", { loops: loops.loops.map((l) => ({ ...l, lastPass: null })) }).detail,
    ).not.toMatch(/ago/);
    expect(
      scanMessage("idle", {
        loops: loops.loops.map((l) => ({ ...l, setting: { key: l.key, on: false } })),
      }).tone,
    ).toBe("off");
    expect(scanMessage("failed", loops).tone).toBe("trouble");
    expect(scanMessage("busy", loops).headline).toMatch(/background/i);
    expect(scanMessage("nothing_due", loops).headline).toMatch(/due/i);
  });
  it("does not replay old outcomes or hide a new background warning", () => {
    for (const outcome of ["busy", "nothing_due", "failed", "done"] as const) {
      expect(scanPhase(false, outcome)).toBe("idle");
      expect(scanPhase(true, outcome)).toBe(outcome);
    }
    expect(scanPhase(false, "running")).toBe("running");
    const paused = {
      loops: loops.loops.map((loop) => ({ ...loop, setting: { key: loop.key, on: false } })),
    };
    for (const outcome of ["busy", "nothing_due", "done"] as const) {
      expect(scanMessage(outcome, paused).headline).toBe("Job search is paused");
    }
  });
  it("limits illustrations to unique employers in the actual results", () => {
    const names = [null, " ", "  Stripe ", "stripe", "Figma", "GitHub", "Spotify", "Tesla"];
    expect(radarCompanies(names.map((company) => ({ company })))).toEqual([
      "Stripe",
      "Figma",
      "GitHub",
      "Spotify",
    ]);
    expect(radarCompanies([])).toEqual([]);
  });
});
