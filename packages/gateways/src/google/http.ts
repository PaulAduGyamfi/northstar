import { trace } from "@opentelemetry/api";

// What src/google/ shares when it talks to Google's OAuth endpoints (NS-320, ADR-0040). Every
// call goes through the global `fetch`, never a port a caller passes in: a fetch-shaped port would
// see the refresh token (as for the draft writer, ADR-0025). Internal to src/google/.

export const TOKEN_URL = "https://oauth2.googleapis.com/token";
const REVOKE_URL = "https://oauth2.googleapis.com/revoke";
const TIMEOUT_MS = 20_000;

// A form POST with no redirects and a time limit; null when Google didn't answer.
export async function post(url: string, body: URLSearchParams): Promise<Response | null> {
  try {
    return await fetch(url, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body,
      redirect: "manual",
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch {
    return null;
  }
}

// The answer's JSON object, or an empty one when it isn't one.
export async function json(res: Response): Promise<Record<string, unknown>> {
  try {
    const parsed: unknown = await res.json();
    return typeof parsed === "object" && parsed !== null ? (parsed as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

// Asks Google to revoke a token (a refresh or access token; either revokes the grant). True when
// Google confirms, or says it already forgot it (400 `invalid_token`).
export async function revokeAtGoogle(token: string): Promise<boolean> {
  const res = await post(REVOKE_URL, new URLSearchParams({ token }));
  if (res === null) return false;
  return res.status === 200 || (res.status === 400 && (await json(res)).error === "invalid_token");
}

type Span = ReturnType<ReturnType<typeof trace.getTracer>["startSpan"]>;

// Runs `fn` in a span that always ends, with the outcome or the error's class name: never a
// token, code, scope list or grant bytes.
export async function inSpan<R extends object>(
  name: string,
  fn: (s: Span) => Promise<R>,
): Promise<R> {
  const s = trace.getTracer("@northstar/gateways").startSpan(name);
  try {
    const r = await fn(s);
    if ("kind" in r && typeof r.kind === "string") s.setAttribute("google.outcome", r.kind);
    return r;
  } catch (error) {
    s.setAttribute("google.error", error instanceof Error ? error.name : "Error");
    throw error;
  } finally {
    s.end();
  }
}
