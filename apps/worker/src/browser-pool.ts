import type { Pool } from "./run-pools.js";

// The apply-browser pool, turned on and off from the app (NS-319 slice 2, ADR-0035). Paul's
// stored `apply_browser` setting (else WORKER_APPLY_BROWSER) is read every CHECK_MS; on, the pool
// is created and run; off, it is shut down. Temporal's Worker then asks running activities to
// cancel at once (shutdownGraceTime 0) and waits for them (no shutdownForceTime); the submit
// activity never reads its cancellation (activities/apply.ts), so a submission already under way
// finishes its steps. A change there would cut it short instead. Nothing else changes: every submission still needs the Gate's approval, and the
// `auto_apply` kill switch still stops one at its next step.
//
// It is itself a Pool for runPools: run() lasts until shutdown(), and a browser pool whose own
// run fails ends it with that error, so the process stops instead of running without the pool
// Paul turned on (as before, when the pool was fixed at start).

export const CHECK_MS = 30_000;
// Failed reads in a row that stop a running pool (fail closed).
export const MAX_FAILED_READS = 3;

// `start_failed`: sending is on, but creating the pool threw (the next check tries again).
// `setting_unreadable`: the setting couldn't be read MAX_FAILED_READS times in a row, so the pool
// isn't running and Northstar can't tell whether sending is on (NS-367). Each shows on Status as
// sending stopped, never as turned off.
export type BrowserPoolState =
  | "running"
  | "off"
  | "no_chromium"
  | "start_failed"
  | "setting_unreadable";

export type BrowserPoolDeps = {
  // The setting in effect now: true when Paul (or the settings file) turned sending on.
  setting: () => Promise<boolean>;
  // Null when no Chromium is named (WORKER_CHROMIUM_PATH): the pool can't run.
  create: (() => Promise<Pool>) | null;
  repeat: (fn: () => void, ms: number) => unknown;
  cancel: (handle: unknown) => void;
  // Each change of state, once, for the log and Health's beat.
  onState: (state: BrowserPoolState) => void;
  // A failed read or create, by error class only; the next check tries again.
  onError: (errorClass: string) => void;
};

export type BrowserPool = Pool & { running: () => boolean };

// The class name only, kept to a plain identifier, never a message.
function errorClass(error: unknown): string {
  const name = error instanceof Error ? error.name : "";
  return /^[A-Za-z][A-Za-z0-9_]{0,63}$/.test(name) ? name : "unknown";
}

export function browserPool(deps: BrowserPoolDeps): BrowserPool {
  let current: { pool: Pool; done: Promise<void> } | null = null;
  let state: BrowserPoolState | null = null;
  let stopped = false;
  let checking: Promise<void> | null = null;
  let failedReads = 0;
  let handle: unknown = null;
  let finish: { resolve: () => void; reject: (e: unknown) => void } | null = null;

  const report = (next: BrowserPoolState) => {
    if (next === state) return;
    state = next;
    deps.onState(next);
  };

  const stopCurrent = async () => {
    const c = current;
    if (c === null) return;
    current = null;
    try {
      c.pool.shutdown();
    } catch {
      // Already stopping.
    }
    await c.done;
  };

  const start = async () => {
    if (deps.create === null) return report("no_chromium");
    const pool = await deps.create();
    if (stopped) {
      // Shut down while it was being created: run and stop it so it lets go of the connection.
      const running = pool.run();
      pool.shutdown();
      await running.catch(() => {});
      return;
    }
    const done = pool.run().then(
      () => {
        // A pool that ended without being asked to (it isn't current any more when asked).
        if (current?.pool === pool) {
          current = null;
          report("off");
        }
      },
      (error: unknown) => {
        if (current?.pool === pool) current = null;
        stopped = true;
        if (handle !== null) deps.cancel(handle);
        finish?.reject(error);
      },
    );
    current = { pool, done };
    report("running");
  };

  const check = (): Promise<void> => {
    // Checks never overlap: one still in flight when the next is due is the one that counts.
    if (checking !== null || stopped) return checking ?? Promise.resolve();
    checking = checkOnce().finally(() => {
      checking = null;
    });
    return checking;
  };

  const checkOnce = async () => {
    let on: boolean;
    try {
      on = await deps.setting();
      failedReads = 0;
    } catch (error) {
      deps.onError(errorClass(error));
      // Fail closed: a setting that can't be read for MAX_FAILED_READS checks in a row (about
      // 90 s) stops a running pool, since Paul may have turned sending off meanwhile. One brief
      // error doesn't, so a submission isn't cut short by a blip.
      failedReads += 1;
      if (failedReads >= MAX_FAILED_READS && !stopped) {
        await stopCurrent();
        // Not "off": Paul's setting may still be on, so Status says sending stopped (NS-367).
        report("setting_unreadable");
      }
      return;
    }
    if (stopped) return;
    try {
      if (on && current === null) await start();
      else if (!on) {
        await stopCurrent();
        report("off");
      }
    } catch (error) {
      // A pool that couldn't be created: the next check tries again. Not a failed read. Sending
      // is on but can't happen, which Status shows (NS-367) instead of the last state.
      deps.onError(errorClass(error));
      if (!stopped && current === null) report("start_failed");
    }
  };

  return {
    running: () => current !== null,
    run: () =>
      new Promise<void>((resolve, reject) => {
        finish = { resolve, reject };
        void check();
        handle = deps.repeat(() => void check(), CHECK_MS);
      }),
    shutdown: () => {
      if (stopped) return;
      stopped = true;
      if (handle !== null) deps.cancel(handle);
      // A check still creating the pool finishes first (it shuts a pool made meanwhile), so the
      // pool has let go of the connection before main.ts closes it.
      void (checking ?? Promise.resolve()).then(stopCurrent).then(() => finish?.resolve());
    },
  };
}
