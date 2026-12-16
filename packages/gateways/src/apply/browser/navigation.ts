import { trace } from "@opentelemetry/api";
import type { DriverPage } from "./driver.js";

// Opening a public posting is the only repeatable browser operation. Keep time for
// the form reader inside the gateway's 60 s step. Never wrap fill, upload, an account
// operation, verification, or the submit click in this loop.
const BACKOFF_MS = 400;
const TRANSIENT =
  /net::ERR_(?:CONNECTION_RESET|CONNECTION_TIMED_OUT|NETWORK_CHANGED|TIMED_OUT|EMPTY_RESPONSE)\b/;
type Navigation = Pick<DriverPage, "goto" | "waitForTimeout">;

// Keep raw headers and arbitrary dates out of Temporal history. A long
// Retry-After never causes the worker to sleep beyond its retry budget.
export class PostingUnavailable extends Error {
  readonly retryAt: Date | null;
  constructor(value?: string) {
    super("posting unavailable");
    const now = Date.now();
    const delay =
      value === undefined
        ? 0
        : /^\d+$/.test(value)
          ? Number(value) * 1000
          : Date.parse(value) - now;
    this.retryAt =
      Number.isFinite(delay) && delay > 0 ? new Date(now + Math.min(delay, 86_400_000)) : null;
  }
}

export class PostingRefused extends Error {}

export async function openPosting(
  page: Navigation,
  url: string,
  timeout: number,
  guard: () => void,
): Promise<void> {
  const budget = Math.min(44_000, timeout);
  const until = Date.now() + budget;
  const span = trace.getActiveSpan();
  for (let attempt = 1; attempt <= 2; attempt++) {
    guard();
    const remaining = until - Date.now();
    if (remaining <= 0)
      throw Object.assign(new Error("posting read timed out"), { name: "TimeoutError" });
    const limit = attempt === 1 && budget > BACKOFF_MS * 2 ? Math.ceil(budget / 2) : remaining;
    span?.setAttribute("northstar.apply.open_attempt", attempt);
    try {
      const response = await page.goto(url, {
        waitUntil: "load",
        timeout: Math.min(limit, remaining),
      });
      guard();
      // A real Playwright response. Do not retry 403/429, a challenge or Retry-After.
      if (
        !response ||
        typeof response !== "object" ||
        !("status" in response) ||
        typeof response.status !== "function"
      )
        return;
      const status: unknown = response.status();
      if (typeof status !== "number" || status < 400) return;
      if (status < 500 && status !== 429 && status !== 408)
        throw new PostingRefused("posting refused");
      const headers =
        "headers" in response && typeof response.headers === "function"
          ? (response.headers() as Record<string, string>)
          : {};
      if (
        (status !== 502 && status !== 503 && status !== 504) ||
        headers["retry-after"] !== undefined ||
        attempt === 2 ||
        until - Date.now() <= BACKOFF_MS
      ) {
        // An unavailable service may serve a branded error page containing a form.
        // Stop here rather than interpreting it as a fresh application.
        throw new PostingUnavailable(headers["retry-after"]);
      }
      span?.setAttribute("northstar.apply.open_retry", "unavailable");
    } catch (error) {
      if (attempt === 2 || !(error instanceof Error) || until - Date.now() <= BACKOFF_MS)
        throw error;
      const timedOut = error.name === "TimeoutError";
      if (!timedOut && !TRANSIENT.test(error.message)) throw error;
      span?.setAttribute("northstar.apply.open_retry", timedOut ? "timeout" : "connection");
    }
    guard();
    await page.waitForTimeout(BACKOFF_MS);
  }
}
