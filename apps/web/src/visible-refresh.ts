import type { ApiResult } from "./system";

// A failed server read replaces the page content, including its normal watcher.
// Keep checking through a temporary outage, but stop for a missing record or session.
export function retryStatusRead(result: ApiResult<unknown> | null) {
  return result?.kind === "unreachable" || (result?.kind === "error" && result.status >= 500);
}

// Application views wait for the next check only while visible. A returning
// tab gets one fresh snapshot immediately, however many checks it missed.
export const REFRESH_MS = 5_000;

export function nextVisibleRefresh(read: () => void, delay = REFRESH_MS) {
  const timer = document.hidden ? undefined : setTimeout(run, delay);
  function stop() {
    clearTimeout(timer);
    document.removeEventListener("visibilitychange", run);
  }
  function run() {
    if (document.hidden) {
      clearTimeout(timer);
      return;
    }
    stop();
    read();
  }
  document.addEventListener("visibilitychange", run);
  return stop;
}

// Pages keep their cadence until unmounted. The drawer schedules its next
// read separately, after the last response tells it whether to keep watching.
export function pollWhileVisible(read: () => void, interval = REFRESH_MS) {
  function tick() {
    cancel = nextVisibleRefresh(tick, interval);
    read();
  }
  let cancel = nextVisibleRefresh(tick, interval);
  return () => cancel();
}
