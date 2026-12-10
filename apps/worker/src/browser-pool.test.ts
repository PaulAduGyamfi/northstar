import { describe, expect, it } from "vitest";
import { type BrowserPoolState, browserPool, CHECK_MS } from "./browser-pool.js";
import type { Pool } from "./run-pools.js";

// The apply-browser pool follows Paul's setting in the app (NS-319 slice 2): on starts it, off
// shuts it down, with no restart. Fakes stand in for Temporal's Worker and the timer.

type FakePool = Pool & { shutdowns: number; fail: (e: Error) => void };

function fakePool(): FakePool {
  let end: { resolve: () => void; reject: (e: unknown) => void } | null = null;
  const pool: FakePool = {
    shutdowns: 0,
    run: () =>
      new Promise<void>((resolve, reject) => {
        end = { resolve, reject };
      }),
    shutdown: () => {
      pool.shutdowns += 1;
      end?.resolve();
    },
    fail: (e) => end?.reject(e),
  };
  return pool;
}

function harness(opts: {
  on: boolean[];
  chromium?: boolean;
  // How many creates throw before one succeeds; true is every one.
  createFails?: boolean | number;
  // Holds the pool's creation until the test lets it finish.
  holdCreate?: Promise<void>;
  // Reads in order, an Error being a failed read; overrides `on` when given.
  reads?: (boolean | Error)[];
}) {
  const settings: (boolean | Error)[] = [...(opts.reads ?? opts.on)];
  const pools: FakePool[] = [];
  const states: BrowserPoolState[] = [];
  const errors: string[] = [];
  let tick: (() => void) | null = null;
  const intervals: number[] = [];
  let cancelled = 0;
  let failsLeft = opts.createFails === true ? Number.POSITIVE_INFINITY : opts.createFails || 0;
  const pool = browserPool({
    setting: async () => {
      const next = settings.shift();
      if (next === undefined) throw new TypeError("no more settings");
      if (next instanceof Error) throw next;
      return next;
    },
    create:
      opts.chromium === false
        ? null
        : async () => {
            if (failsLeft > 0) {
              failsLeft -= 1;
              throw new RangeError("could not connect");
            }
            await opts.holdCreate;
            const p = fakePool();
            pools.push(p);
            return p;
          },
    repeat: (fn, ms) => {
      tick = fn;
      intervals.push(ms);
      return "handle";
    },
    cancel: () => {
      cancelled += 1;
    },
    onState: (s) => states.push(s),
    onError: (e) => errors.push(e),
  });
  const settle = () => new Promise((r) => setTimeout(r, 0));
  return {
    pool,
    pools,
    states,
    errors,
    intervals,
    cancelled: () => cancelled,
    settle,
    next: async () => {
      tick?.();
      await settle();
    },
  };
}

describe("browserPool", () => {
  it("starts no pool while sending is off, and checks again every 30 seconds", async () => {
    const h = harness({ on: [false] });
    void h.pool.run();
    await h.settle();
    expect([h.pools.length, h.states, h.intervals, h.pool.running()]).toEqual([
      0,
      ["off"],
      [CHECK_MS],
      false,
    ]);
  });

  it("starts the pool when Paul turns sending on, with no restart, and only once", async () => {
    const h = harness({ on: [false, true, true] });
    void h.pool.run();
    await h.settle();
    await h.next();
    await h.next();
    expect([h.pools.length, h.states, h.pool.running()]).toEqual([1, ["off", "running"], true]);
  });

  it("shuts the pool down when Paul turns sending off, and starts a new one when it is on again", async () => {
    const h = harness({ on: [true, false, true] });
    void h.pool.run();
    await h.settle();
    await h.next();
    expect([h.pools[0]?.shutdowns, h.pool.running()]).toEqual([1, false]);
    await h.next();
    expect([h.pools.length, h.states]).toEqual([2, ["running", "off", "running"]]);
  });

  it("never starts the pool without a Chromium to run, and says so once", async () => {
    const h = harness({ on: [true, true], chromium: false });
    void h.pool.run();
    await h.settle();
    await h.next();
    expect([h.pools.length, h.states, h.pool.running()]).toEqual([0, ["no_chromium"], false]);
  });

  it("never counts a failed read as on: it reports the error's class and tries again", async () => {
    const h = harness({ on: [] });
    void h.pool.run();
    await h.settle();
    await h.next();
    expect([h.pools.length, h.errors, h.states]).toEqual([0, ["TypeError", "TypeError"], []]);
  });

  it("counts failed reads only in a row: a good read in between keeps the pool running", async () => {
    const fail = () => new TypeError("read failed");
    const reads: (boolean | Error)[] = [true, fail(), fail(), true, fail(), fail()];
    const h = harness({ on: [], reads });
    void h.pool.run();
    await h.settle();
    for (let i = 0; i < 5; i++) await h.next();
    expect([h.pool.running(), h.pools.length, h.errors.length]).toEqual([true, 1, 4]);
  });

  it("marks a pool that ended on its own as off, and starts a new one on the next check", async () => {
    const h = harness({ on: [true, true] });
    void h.pool.run();
    await h.settle();
    // Temporal stopped the Worker by itself.
    h.pools[0]?.shutdown();
    await h.settle();
    const afterEnd = h.pool.running();
    await h.next();
    expect([afterEnd, h.pools.length, h.states]).toEqual([false, 2, ["running", "off", "running"]]);
  });

  it("keeps a running pool through one failed read, and stops it after three in a row", async () => {
    // One "on", then reads that fail (the harness throws once its list runs out).
    const h = harness({ on: [true] });
    void h.pool.run();
    await h.settle();
    await h.next();
    await h.next();
    const afterTwo = h.pool.running();
    await h.next();
    expect([afterTwo, h.pool.running(), h.pools[0]?.shutdowns, h.states]).toEqual([
      true,
      false,
      1,
      ["running", "setting_unreadable"],
    ]);
  });

  it("says the setting can't be read after three failed reads in a row, with no pool running too", async () => {
    const fail = () => new TypeError("read failed");
    const h = harness({ on: [], reads: [false, fail(), fail(), fail(), true] });
    void h.pool.run();
    await h.settle();
    for (let i = 0; i < 2; i++) await h.next();
    const afterTwo = [...h.states];
    await h.next();
    const afterThree = [...h.states];
    await h.next();
    expect([afterTwo, afterThree, h.states, h.pool.running()]).toEqual([
      ["off"],
      ["off", "setting_unreadable"],
      ["off", "setting_unreadable", "running"],
      true,
    ]);
  });

  it("says the pool won't start while creating it throws, and running once it starts", async () => {
    const h = harness({ on: [true, true, true], createFails: 2 });
    void h.pool.run();
    await h.settle();
    await h.next();
    const failing = [...h.states];
    await h.next();
    expect([failing, h.states, h.pool.running()]).toEqual([
      ["start_failed"],
      ["start_failed", "running"],
      true,
    ]);
  });

  it("reports a pool it couldn't create and tries again on the next check", async () => {
    const h = harness({ on: [true, true], createFails: true });
    void h.pool.run();
    await h.settle();
    await h.next();
    expect([h.errors, h.pool.running()]).toEqual([["RangeError", "RangeError"], false]);
  });

  it("ends with the pool's own error when the running pool fails, so the process stops", async () => {
    const h = harness({ on: [true] });
    const running = h.pool.run();
    await h.settle();
    h.pools[0]?.fail(new Error("pool died"));
    await expect(running).rejects.toThrow("pool died");
    expect(h.cancelled()).toBe(1);
  });

  it("shuts the running pool down and ends when the worker stops", async () => {
    const h = harness({ on: [true] });
    const running = h.pool.run();
    await h.settle();
    h.pool.shutdown();
    await expect(running).resolves.toBeUndefined();
    expect([h.pools[0]?.shutdowns, h.cancelled()]).toEqual([1, 1]);
  });

  it("creates no pool when the worker stops while the setting is still being read", async () => {
    const h = harness({ on: [true] });
    const running = h.pool.run();
    h.pool.shutdown();
    await expect(running).resolves.toBeUndefined();
    expect([h.pools.length, h.pool.running()]).toEqual([0, false]);
  });

  it("stops a pool that was still being created when the worker stopped, before it ends", async () => {
    let release = () => {};
    const holdCreate = new Promise<void>((r) => {
      release = r;
    });
    const h = harness({ on: [true], holdCreate });
    const running = h.pool.run();
    await h.settle();
    h.pool.shutdown();
    release();
    await expect(running).resolves.toBeUndefined();
    expect([h.pools.length, h.pools[0]?.shutdowns, h.pool.running()]).toEqual([1, 1, false]);
  });
});
