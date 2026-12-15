import { expect, it } from "vitest";
import { loopRows } from "./loops";
import type { HealthView } from "./system";
import { writeHolds } from "./write-holds";

const writes = {
  status: "connected" as const,
  connectedAt: null,
  canConnect: true,
  waiting: { replies: 2, plans: 1 },
};
const part = (
  subsystem: string,
  kind: "worker" | "switch",
  health: "down" | "healthy" = "down",
) => ({ subsystem, kind, health, reason: "", retryAt: null });
const health: HealthView = {
  overall: "healthy",
  subsystems: [part("worker:pipeline", "worker", "healthy")],
};
const loops = {
  loops: ["gmail_drafts", "prep_writes"].map((key) => ({
    key,
    setting: null,
    everyMinutes: 5,
    lastPass: { minutesAgo: 2, outcome: "ran" },
  })),
};
it("only offers the paused switches that apply to approved work", () => {
  const h = {
    ...health,
    subsystems: [
      ...health.subsystems,
      part("google_writes", "switch"),
      part("gmail_drafts", "switch"),
      part("calendar_writes", "switch"),
    ],
  };
  expect(writeHolds(writes, h, loops, "mail").paused.map((p) => p.subsystem)).toEqual([
    "google_writes",
    "gmail_drafts",
  ]);
  expect(writeHolds(writes, h, loops, "calendar").paused.map((p) => p.subsystem)).toEqual([
    "google_writes",
    "calendar_writes",
  ]);
  expect(
    writeHolds({ ...writes, waiting: { replies: 0, plans: 0 } }, h, loops, "all").lines,
  ).toEqual([]);
  expect(writeHolds({ ...writes, waiting: null }, h, loops, "all").paused).toEqual([]);
});
it("separates a stopped process, a failed write, an old pass and missing access", () => {
  const stopped = { ...health, subsystems: [part("worker:pipeline", "worker")] };
  expect(writeHolds(writes, stopped, loops, "all").lines.join(" ")).toContain("Restart Northstar");
  expect(writeHolds(writes, null, null, "all").lines.join(" ")).not.toContain("Restart");
  expect(writeHolds(writes, health, loops, "all").lines).toEqual([]);
  expect(writeHolds({ ...writes, status: "broken" }, health, loops, "all").access).toBe(true);
  const mixed = {
    loops: loops.loops.map((l, i) => ({
      ...l,
      lastPass: i ? { outcome: "failed", minutesAgo: 1 } : { outcome: "ran", minutesAgo: 20 },
    })),
  };
  const result = writeHolds(writes, health, mixed, "all");
  expect(result.lines.join(" ")).toMatch(/20 minutes ago.*failed/i);
  expect(result.lines.join(" ")).not.toContain("Restart");
});

it("does not report running writers based on an old pass while saving is paused, stopped or overdue", () => {
  for (const [subsystem, kind, expected] of [
    ["worker:pipeline", "worker", ["Stopped", "Stopped"]],
    ["google_writes", "switch", ["Paused", "Paused"]],
    ["calendar_writes", "switch", ["Running", "Paused"]],
    ["gmail_drafts", "switch", ["Paused", "Running"]],
  ] as const) {
    expect(
      loopRows(loops, { ...health, subsystems: [part(subsystem, kind)] }).map((row) => row.label),
    ).toEqual(expected);
  }
  expect(
    loopRows({ loops: loops.loops.map((l) => ({ ...l, everyMinutes: 0.5 })) }, health).map(
      (row) => row.label,
    ),
  ).toEqual(["Overdue", "Overdue"]);
});
