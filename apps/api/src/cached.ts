// A value read at most once per `ms` (NS-337 slice 2): the usual step times read every
// application's history, and the page asks every 5 seconds. A failed read is never kept, so the
// next call tries again.
export function cachedFor<T>(ms: number, load: () => Promise<T>, now: () => number = Date.now) {
  let kept: { value: T; at: number } | null = null;
  let pending: Promise<T> | null = null;
  return async (): Promise<T> => {
    if (kept !== null && now() - kept.at < ms) return kept.value;
    // Callers at the same moment share one read.
    pending ??= load()
      .then((value) => {
        kept = { value, at: now() };
        return value;
      })
      .finally(() => {
        pending = null;
      });
    return pending;
  };
}
