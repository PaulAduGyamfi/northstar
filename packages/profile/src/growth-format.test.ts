import { describe, expect, it } from "vitest";
import {
  formatGrowthTracks,
  parseGrowthTracks,
  type TrackLine,
  trackAtLine,
  unwritableTrack,
} from "./growth-file.js";

// The app's growth tracks written as the command's file and read back by its parser (NS-324).
// Invented tracks only.

const FULL: TrackLine = {
  key: "cloud-cert",
  name: "Cloud certification",
  type: "cert",
  status: "active",
  priority: 4,
  target: "2027-02-01",
  untouchedDays: 10,
  next: { minutes: 60, title: "Practice exam 1" },
  goal: "Pass the associate exam",
  doneWhen: "Certificate issued",
  milestones: [
    { title: "Practice exams at 80%", doneOn: "2026-11-20" },
    { title: "Exam booked", doneOn: null },
  ],
};

const BARE: TrackLine = {
  key: "side-app",
  name: "Budget app",
  type: "project",
  status: "paused",
  priority: 2,
  target: null,
  untouchedDays: 7,
  next: null,
};

describe("formatGrowthTracks", () => {
  it("writes tracks the command's parser reads back unchanged", () => {
    const { text } = formatGrowthTracks([FULL, BARE]);
    expect(parseGrowthTracks(text)).toEqual({ ok: true, value: [FULL, BARE] });
  });

  it("gives each track's first line, so a parser problem names its track", () => {
    const { firstLines } = formatGrowthTracks([FULL, BARE]);
    // The full track takes a line, a goal, a done-when and two milestones: five lines.
    expect(firstLines).toEqual([1, 6]);
    expect(trackAtLine(firstLines, 4)).toBe(0);
    expect(trackAtLine(firstLines, 6)).toBe(1);
  });

  it("lets the parser refuse what the command refuses", () => {
    const { text, firstLines } = formatGrowthTracks([BARE, { ...FULL, priority: 9 }]);
    const parsed = parseGrowthTracks(text);
    expect(parsed.ok).toBe(false);
    if (!parsed.ok) {
      expect(parsed.error.map((p) => trackAtLine(firstLines, p.line))).toEqual([1]);
    }
  });
});

describe("unwritableTrack", () => {
  it("finds a separator, a line break or a control character in any text", () => {
    expect(unwritableTrack(FULL)).toBe(false);
    expect(unwritableTrack({ ...BARE, name: "App | target 2027-01-01" })).toBe(true);
    expect(unwritableTrack({ ...FULL, goal: "Pass\nthe exam" })).toBe(true);
    expect(unwritableTrack({ ...FULL, next: { minutes: 30, title: "Read\tchapter" } })).toBe(true);
    expect(unwritableTrack({ ...FULL, milestones: [{ title: "A\u2028B", doneOn: null }] })).toBe(
      true,
    );
  });
});
