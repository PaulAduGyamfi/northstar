import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { type Beat, browserReadiness, HEARTBEAT_MS, startHeartbeats } from "./heartbeat.js";

// The worker's heartbeats (NS-225 slice 3), on fake timers.

const STARTED = new Date("2026-11-27T18:00:00Z");
const BEATS: Beat[] = [
  { queue: "pipeline", enabled: true, startedAt: STARTED },
  { queue: "apply-browser", enabled: false, startedAt: STARTED },
];

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

const deps = (record: (b: Beat) => Promise<void>, errors: string[] = []) => ({
  record,
  every: (fn: () => void, ms: number) => setInterval(fn, ms),
  cancel: (h: unknown) => clearInterval(h as ReturnType<typeof setInterval>),
  onError: (e: string) => errors.push(e),
});

describe("startHeartbeats", () => {
  it("beats for every pool at once, then every 30 s, until stopped", async () => {
    const seen: string[] = [];
    const hb = startHeartbeats(
      BEATS,
      deps(async (b) => {
        seen.push(b.queue);
      }),
    );
    await vi.advanceTimersByTimeAsync(HEARTBEAT_MS * 2);
    hb.stop();
    await vi.advanceTimersByTimeAsync(HEARTBEAT_MS * 2);
    expect(seen).toEqual([
      "pipeline",
      "apply-browser",
      "pipeline",
      "apply-browser",
      "pipeline",
      "apply-browser",
    ]);
  });

  it("reads a pool that starts and stops at each beat, so Health follows it (NS-319 slice 2)", async () => {
    let browserOn = false;
    const seen: boolean[] = [];
    const hb = startHeartbeats(
      () => [{ queue: "apply-browser", enabled: browserOn, startedAt: STARTED }],
      deps(async (b) => {
        seen.push(b.enabled);
      }),
    );
    browserOn = true;
    await vi.advanceTimersByTimeAsync(HEARTBEAT_MS);
    hb.stop();
    expect(seen).toEqual([false, true]);
  });

  it("logs a failed beat by its error class only, and keeps beating", async () => {
    const errors: string[] = [];
    let calls = 0;
    const hb = startHeartbeats(
      [BEATS[0] as Beat],
      deps(async () => {
        calls++;
        if (calls === 1) {
          const e = new Error("connection to postgres://user:secret@host failed");
          e.name = "DatabaseError";
          throw e;
        }
      }, errors),
    );
    await vi.advanceTimersByTimeAsync(HEARTBEAT_MS);
    hb.stop();
    expect([calls, errors]).toEqual([2, ["DatabaseError"]]);
  });

  it("logs an error whose name isn't a plain identifier as unknown", async () => {
    const errors: string[] = [];
    const hb = startHeartbeats(
      [BEATS[0] as Beat],
      deps(async () => {
        const e = new Error("x");
        e.name = "failed for user secret at host";
        throw e;
      }, errors),
    );
    await vi.advanceTimersByTimeAsync(0);
    hb.stop();
    expect(errors).toEqual(["unknown"]);
  });

  it("skips a beat while the last one is still in flight", async () => {
    let calls = 0;
    let release = () => {};
    const hb = startHeartbeats(
      [BEATS[0] as Beat],
      deps(() => {
        calls++;
        return new Promise<void>((r) => (release = r));
      }),
    );
    await vi.advanceTimersByTimeAsync(HEARTBEAT_MS * 3);
    expect(calls).toBe(1);
    release();
    await vi.advanceTimersByTimeAsync(HEARTBEAT_MS);
    hb.stop();
    expect(calls).toBe(2);
  });
});

describe("browserReadiness (NS-360 slice 2)", () => {
  it("says no browser when sending is on with none named, whatever the path", () => {
    expect([
      browserReadiness("no_chromium", null),
      browserReadiness("no_chromium", "/opt/chrome"),
    ]).toEqual(["no_browser", "no_browser"]);
  });

  it("says headless shell when the named browser is Playwright's headless shell, running or off", () => {
    const shell = "/ms-playwright/chromium_headless_shell-1100/chrome-linux/headless_shell";
    expect([
      browserReadiness("running", shell),
      browserReadiness("off", shell),
      browserReadiness(null, shell),
    ]).toEqual(["headless_shell", "headless_shell", "headless_shell"]);
  });

  it("passes on a pool that won't start or can't read its setting, whatever the path (NS-367)", () => {
    expect([
      browserReadiness("start_failed", "/opt/pw-browsers/chromium"),
      browserReadiness("setting_unreadable", null),
    ]).toEqual(["start_failed", "setting_unreadable"]);
  });

  it("says nothing for full Chromium, or when no browser is named and sending is off", () => {
    expect([
      browserReadiness("running", "/opt/pw-browsers/chromium"),
      browserReadiness("off", null),
    ]).toEqual([null, null]);
  });
});
