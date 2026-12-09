import { describe, expect, it } from "vitest";
import type { ApplicationStatus } from "./application-status.js";
import { RECENT_RUNS, STARTING_GUESS_MINUTES, usualStepMinutes } from "./step-timing.js";

// How long Northstar's own steps usually take (NS-337 slice 2), from stored status moves only.
const T0 = Date.parse("2026-12-01T10:00:00Z");
const at = (minutes: number) => new Date(T0 + minutes * 60_000);
const move = (to: ApplicationStatus, minutes: number) => ({ to, at: at(minutes) });

// One application prepared in `prepare` minutes and sent in `send`, starting at `start`.
const run = (start: number, prepare: number, send: number) => ({
  moves: [
    move("queued", start),
    move("package_ready", start + 1),
    move("awaiting_approval", start + prepare),
    move("submitting", start + prepare + 30),
    move("submitted", start + prepare + 30 + send),
  ],
});

describe("usualStepMinutes", () => {
  it("uses the starting guesses until there are three past runs", () => {
    expect(usualStepMinutes([run(0, 8, 2), run(100, 8, 2)])).toEqual({
      prepare: { minutes: STARTING_GUESS_MINUTES.prepare, measured: false },
      send: { minutes: STARTING_GUESS_MINUTES.send, measured: false },
    });
  });

  it("takes the median of past runs, measured from the move in to the move out", () => {
    expect(usualStepMinutes([run(0, 4, 1), run(100, 10, 3), run(200, 6, 2)])).toEqual({
      prepare: { minutes: 6, measured: true },
      send: { minutes: 2, measured: true },
    });
  });

  it("counts only the newest runs, so a change in how long things take shows soon", () => {
    const old = Array.from({ length: RECENT_RUNS }, (_, i) => run(i * 100, 30, 1));
    const recent = Array.from({ length: RECENT_RUNS }, (_, i) => run(100_000 + i * 100, 4, 1));
    expect(usualStepMinutes([...old, ...recent]).prepare).toEqual({ minutes: 4, measured: true });
  });

  it("leaves out a run that stopped for hours, which says nothing about a usual length", () => {
    const stalled = { moves: [move("queued", 0), move("awaiting_approval", 7 * 60)] };
    expect(usualStepMinutes([stalled, stalled, stalled]).prepare.measured).toBe(false);
  });

  it("never says less than a minute", () => {
    const quick = { moves: [move("queued", 0), move("awaiting_approval", 0.1)] };
    expect(usualStepMinutes([quick, quick, quick]).prepare).toEqual({
      minutes: 1,
      measured: true,
    });
  });

  it("starts the getting-ready stretch again when an application is prepared a second time", () => {
    const again = {
      moves: [
        move("queued", 0),
        move("awaiting_approval", 5),
        move("queued", 600),
        move("awaiting_approval", 609),
      ],
    };
    // Its two rounds (5 and 9 minutes) and one more run make three: measured, median 9.
    expect(usualStepMinutes([again, run(1000, 9, 1)]).prepare).toEqual({
      minutes: 9,
      measured: true,
    });
  });
});
