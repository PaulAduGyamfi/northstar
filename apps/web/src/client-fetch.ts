// The web app's browser calls to its own API (/api/*, rewritten to the API) with a time limit
// (RES-005, NS-176): a request that hangs ends in the caller's existing "couldn't reach" message
// instead of a spinner that never stops. Plain setTimeout, so tests can drive it.
export const CLIENT_TIMEOUT_MS = 15_000;

// A caller that waits on the model (adding a resume, NS-299) passes its own longer limit.
export async function apiFetch(
  path: string,
  { showProgress, ...init }: RequestInit & { showProgress?: boolean } = {},
  fetchFn: typeof fetch = fetch,
  timeoutMs: number = CLIENT_TIMEOUT_MS,
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(
    () => controller.abort(new DOMException("timed out", "TimeoutError")),
    timeoutMs,
  );
  const write = typeof window !== "undefined" && init.method && init.method.toUpperCase() !== "GET";
  let waiting = false;
  const slow =
    write || (typeof window !== "undefined" && showProgress)
      ? setTimeout(() => {
          waiting = true;
          window.dispatchEvent(new Event("ns:waiting"));
        }, 450)
      : undefined;
  try {
    const signal = init.signal
      ? AbortSignal.any([init.signal, controller.signal])
      : controller.signal;
    const response = await fetchFn(path, { ...init, signal });
    if (write && response.ok) window.dispatchEvent(new Event("ns:changed"));
    return response;
  } finally {
    clearTimeout(timer);
    clearTimeout(slow);
    if (waiting) window.dispatchEvent(new Event("ns:done"));
  }
}

// A request that ran out of time may still have reached the API and done its work: say so, never
// "nothing was done" (a decision Paul doesn't see would pass its undo window unseen).
export const TIMED_OUT_MESSAGE =
  "No answer in time. It may have gone through: reload the page to see where things stand.";

export const isTimeout = (error: unknown): boolean =>
  error instanceof DOMException && error.name === "TimeoutError";
