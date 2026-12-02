// Runs the worker pools together and stops them together (NS-225). Plain code over a small
// interface, so it is tested with fakes; main.ts passes Temporal's Workers.
//
// A pool must never be silently down while another runs: when one pool's run ends or fails, every
// other pool is shut down, and the first failure is the one rethrown (not a later error from stopping).
// Temporal's NativeConnection can't close while any Worker still holds it, so main.ts closes it
// only after this returns.

export type Pool = {
  run(): Promise<void>;
  shutdown(): void;
};

export async function runPools(pools: readonly Pool[]): Promise<void> {
  let failure: { error: unknown } | null = null;
  // Stopping starts once: a pool that ends because it was asked doesn't ask the rest again.
  let stopping = false;
  const stopOthers = (except: Pool | null) => {
    stopping = true;
    for (const p of pools) {
      if (p === except) continue;
      try {
        p.shutdown();
      } catch {
        // Already stopping or stopped: nothing more to do for it.
      }
    }
  };
  await Promise.allSettled(
    pools.map((p) =>
      p.run().then(
        // A pool that ends on its own (a signal stopped Temporal's Worker) stops the others too:
        // the browser pool's supervisor (NS-319 slice 2) only ends when asked.
        () => {
          if (!stopping) stopOthers(p);
        },
        (error: unknown) => {
          failure ??= { error };
          stopOthers(p);
        },
      ),
    ),
  );
  if (failure !== null) throw (failure as { error: unknown }).error;
}

// Stops pools that were created but never run (a later pool's creation failed), so they let go of
// the connection: each is started and shut down at once. Relies on @temporalio/worker 1.25's
// run() marking the worker running before its first await (true while no Temporal plugin is
// configured): with a plugin, shutdown() right after run() would throw and be ignored here.
export async function stopPools(pools: readonly Pool[]): Promise<void> {
  await Promise.allSettled(
    pools.map((p) => {
      const running = p.run();
      try {
        p.shutdown();
      } catch {
        // Nothing to stop.
      }
      return running;
    }),
  );
}
