import { SpanStatusCode, trace } from "@opentelemetry/api";
import { FetchRefused, readCapped } from "../fetch.js";
import type { PollGuard } from "../poll.js";
import type { JobDataConfig } from "./config.js";
import { ANSWERS_IDS, type JobDataEndpoint, jobDataUrl } from "./endpoints.js";
import { type JobDataPosting, parseExpiredIds, parseJobs } from "./postings.js";

// The job-data provider's client (NS-514). It has no caller yet: a later slice binds it to a
// worker loop. Every request passes, in order:
// 1. the endpoint allowlist (`jobDataUrl`), before any port runs;
// 2. the setting (`JOB_DATA=on`) and a key;
// 3. the `source:jobdata` kill switch;
// 4. the day's and the month's request caps;
// 5. the `source:jobdata` breaker.
// Only then is the request counted and sent: https to the fixed host, the key in the
// Authorization header only, no redirect followed (the key never reaches another host), within
// JOB_DATA_TIMEOUT_MS and JOB_DATA_MAX_BYTES. Nothing here feeds discovery or the watchlist
// (terms §9.7).

// The kill switch and the breaker share the name, as a board's `source:<ats>` do.
export const JOB_DATA_SUBSYSTEM = "source:jobdata";

// The provider times a request out at 60 s (its FAQ); a little more covers the transfer.
export const JOB_DATA_TIMEOUT_MS = 65_000;
// A page of 1,000 jobs with plain-text descriptions, with room to spare.
export const JOB_DATA_MAX_BYTES = 25 * 1024 * 1024;

export type JobDataPorts = {
  config: JobDataConfig;
  guard: PollGuard;
  requests: {
    // Requests sent since the start of the UTC day and month.
    count: () => Promise<{ today: number; month: number }>;
    // Called just before a request is sent, so a request that went out always counts.
    record: (endpoint: JobDataEndpoint) => Promise<void>;
  };
  fetch: typeof fetch;
};

export type JobDataResult =
  | { kind: "off" }
  | { kind: "no_key" }
  | { kind: "paused" }
  | { kind: "capped"; window: "day" | "month" }
  | { kind: "held_back"; retryAt: Date }
  | { kind: "refused"; status: number }
  | { kind: "failed"; code: "no_answer" | "rate_limited" | "server_error" | "invalid_answer" }
  | { kind: "jobs"; postings: JobDataPosting[]; dropped: number }
  | { kind: "expired"; providerIds: string[] };

type Answer = Exclude<
  JobDataResult,
  { kind: "off" | "no_key" | "paused" | "capped" | "held_back" }
>;

export async function requestJobData(
  ports: JobDataPorts,
  endpoint: string,
  query: Record<string, string> = {},
): Promise<JobDataResult> {
  // Throws EndpointNotAllowed for `active-jb` or any other path, before anything else runs.
  const url = jobDataUrl(endpoint, query);
  const allowed = endpoint as JobDataEndpoint;
  if (!ports.config.on) return { kind: "off" };
  const key = ports.config.apiKey;
  if (key === null) return { kind: "no_key" };
  if (!(await ports.guard.isOn(JOB_DATA_SUBSYSTEM))) return { kind: "paused" };
  const used = await ports.requests.count();
  if (used.today >= ports.config.dailyRequests) return { kind: "capped", window: "day" };
  if (used.month >= ports.config.monthlyRequests) return { kind: "capped", window: "month" };
  const decision = await ports.guard.acquire(JOB_DATA_SUBSYSTEM);
  if (!decision.allowed) return { kind: "held_back", retryAt: decision.retryAt };
  const probeToken = decision.probe ? decision.probeToken : null;

  const tracer = trace.getTracer("@northstar/sources");
  return tracer.startActiveSpan("source.job_data", async (span) => {
    span.setAttribute("northstar.job_data.endpoint", allowed);
    try {
      // Counted before it is sent, so a crash can't spend quota uncounted. If this write throws,
      // nothing is sent and a probe is left to expire on its own (PROBE_TIMEOUT_MS). Count and
      // record aren't one step: keep a single caller loop so two runs can't both pass a cap.
      await ports.requests.record(allowed);
      const { answer, breakerOk } = await send(ports, url, key, allowed);
      await ports.guard.report(
        JOB_DATA_SUBSYSTEM,
        breakerOk ? { ok: true } : { ok: false, error: "JobDataUnavailable" },
        probeToken,
      );
      span.setAttribute("northstar.job_data.outcome", answer.kind);
      // A fixed code, never text, so a failure says which kind it was.
      if (answer.kind === "failed") span.setAttribute("northstar.job_data.code", answer.code);
      if (answer.kind === "jobs") {
        span.setAttribute("northstar.job_data.postings", answer.postings.length);
        span.setAttribute("northstar.job_data.dropped", answer.dropped);
      }
      if (answer.kind === "expired") {
        span.setAttribute("northstar.job_data.expired", answer.providerIds.length);
      }
      return answer;
    } catch (error) {
      // Only the error's class: a message could quote the request.
      span.setStatus({ code: SpanStatusCode.ERROR, message: (error as Error).name });
      throw error;
    } finally {
      span.end();
    }
  });
}

// One request and its answer. `breakerOk` is false only when the provider didn't answer, or
// answered 429 or 5xx: a 4xx is the provider answering (a wrong key, a bad query).
async function send(
  ports: JobDataPorts,
  url: URL,
  key: string,
  endpoint: JobDataEndpoint,
): Promise<{ answer: Answer; breakerOk: boolean }> {
  let res: Response;
  try {
    res = await ports.fetch(url, {
      method: "GET",
      // `error`: a redirect throws instead of carrying the key to wherever it points.
      redirect: "error",
      signal: AbortSignal.timeout(JOB_DATA_TIMEOUT_MS),
      headers: { authorization: `Bearer ${key}`, accept: "application/json" },
    });
  } catch {
    return { answer: { kind: "failed", code: "no_answer" }, breakerOk: false };
  }
  trace.getActiveSpan()?.setAttribute("http.response.status_code", res.status);
  if (res.status === 429) return failed("rate_limited", res);
  if (res.status >= 500) return failed("server_error", res);
  if (res.status !== 200) {
    await res.body?.cancel();
    return { answer: { kind: "refused", status: res.status }, breakerOk: true };
  }
  let text: string;
  try {
    text = await readCapped(res, JOB_DATA_MAX_BYTES);
  } catch (error) {
    // Too big: the provider answered, with more than we read. A body that stalled past the time
    // limit or was cut off is no answer, and counts against the breaker.
    return error instanceof FetchRefused
      ? { answer: { kind: "failed", code: "invalid_answer" }, breakerOk: true }
      : { answer: { kind: "failed", code: "no_answer" }, breakerOk: false };
  }
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    // Not JSON: the provider answered, but with nothing usable.
    return { answer: { kind: "failed", code: "invalid_answer" }, breakerOk: true };
  }
  if (ANSWERS_IDS.has(endpoint)) {
    const providerIds = parseExpiredIds(body);
    return providerIds
      ? { answer: { kind: "expired", providerIds }, breakerOk: true }
      : { answer: { kind: "failed", code: "invalid_answer" }, breakerOk: true };
  }
  const jobs = parseJobs(body);
  return jobs
    ? { answer: { kind: "jobs", ...jobs }, breakerOk: true }
    : { answer: { kind: "failed", code: "invalid_answer" }, breakerOk: true };
}

// A 429 or 5xx: the provider is overloaded or down, which counts against the breaker.
async function failed(
  code: "rate_limited" | "server_error",
  res: Response,
): Promise<{ answer: Answer; breakerOk: boolean }> {
  await res.body?.cancel();
  return { answer: { kind: "failed", code }, breakerOk: false };
}
