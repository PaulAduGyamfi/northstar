import type { IncomingMessage, ServerResponse } from "node:http";
import { PUBLIC_CARD_HEADERS } from "@northstar/domain";
import { type Span, SpanStatusCode, trace } from "@opentelemetry/api";
import { authEndpoints, SESSION_COOKIE } from "./auth.js";
import type { ApiConfig } from "./config.js";
import { type AnyEndpoint, PAGE_TYPES } from "./endpoint.js";
import { keyMatches, type Sessions } from "./sessions.js";

// The API's request handling (NS-156): host, origin and content-type checks, routing, the
// session, input and output schemas, and one `api.request` span per request. Plain node:http,
// no framework: three endpoints don't need one, and every rule here is visible.

// A path an endpoint may redirect to (NS-320): letters, digits, `/`, `-` and `_`, then an optional
// query of the same plus `=` and `&`. No `//`, scheme or `@`, so it can't name another host.
const WEB_PATH = /^\/(?!\/)[A-Za-z0-9/_-]*(\?[A-Za-z0-9=&_-]+)?$/;

// Allowed raster image types for binary GET endpoints (never SVG, which can carry scripts).
const BINARY_IMAGE_TYPES = new Set([
  "image/png",
  "image/jpeg",
  "image/webp",
  "image/x-icon",
  "image/vnd.microsoft.icon",
  "image/gif",
]);
// The largest body read; anything bigger is refused before parsing.
export const MAX_BODY_BYTES = 16 * 1024;

// A session token as sessions.ts makes it (32 random bytes, base64url). Any other cookie value is
// treated as no session without hashing or looking it up.
const TOKEN = /^[A-Za-z0-9_-]{43}$/;

// An extension's Origin: Chrome extension ids are 32 letters a to p. Any installed extension can
// send one, so it is a filter, not the check: the extension token is (NS-128).
const EXTENSION_ORIGIN = /^chrome-extension:\/\/[a-p]{32}$/;
// The longest Bearer value worth hashing; anything longer is refused unread.
const MAX_BEARER = 512;

// A public route's template (NS-525, ADR-0081 item 6): fixed segments, one `:token`, then at most
// one fixed segment (`/p/:token`, `/p/:token/card.svg`). The token segment is URL-safe only.
const TEMPLATE = /^(\/[a-z0-9-]+)+\/:token(\/[a-z0-9.-]+)?$/;
// Any one non-empty segment fills `:token`: the endpoint's own schema judges its shape, so a
// malformed token gets the same public 404 as an unknown one.
const ANY_SEGMENT = /^[^/]{1,512}$/;

// The fixed part before `:token` ("/p/"): any path under it with no fixed route is public's to
// answer, so no path there gets the API's JSON 404 instead.
const publicPrefix = (template: string): string => template.slice(0, template.indexOf(":token"));

// The token in `path` when it fits `template`, else null.
function matchTemplate(template: string, path: string): string | null {
  const want = template.split("/");
  const got = path.split("/");
  if (want.length !== got.length) return null;
  let token: string | null = null;
  for (const [i, part] of want.entries()) {
    const seg = got[i] ?? "";
    if (part === ":token") {
      if (!ANY_SEGMENT.test(seg)) return null;
      token = seg;
    } else if (part !== seg) {
      return null;
    }
  }
  return token;
}

// The one public POST (NS-540, ADR-0086 item 2), by its fixed path. Any other needs its own ADR.
const PUBLIC_POSTS: ReadonlySet<string> = new Set(["/try/career-dna"]);
const onPublicPost = (req: IncomingMessage) =>
  PUBLIC_POSTS.has((req.url ?? "/").split("?", 1)[0] ?? "");

// How long the public POST may hold one of its few in-flight places (ADR-0086 item 5): its body
// must arrive within `bodyMs` of admission, and the whole request must end within `totalMs`
// (the parse's 5 s and the model's 30 s fit inside). Past either, the connection is destroyed
// and the place freed, so a stalled upload or a hung handler can't lock strangers out.
export const PUBLIC_POST_DEADLINES = { bodyMs: 15_000, totalMs: 60_000 };

// Only a public GET page may have a template, and a public endpoint must be one (ADR-0081 item 6),
// but for the one named public POST, which must admit before its body is read (ADR-0086 item 2).
function checkPublic(ep: AnyEndpoint): void {
  const templated = ep.path.includes(":");
  if (ep.auth === "public" && ep.method === "POST") {
    if (!PUBLIC_POSTS.has(ep.path) || ep.page !== undefined || ep.admit === undefined) {
      throw new Error("a public endpoint is a GET page, or /try/career-dna's POST with admission");
    }
    return;
  }
  if (ep.admit !== undefined) throw new Error("only the public POST admits");
  if (templated && !TEMPLATE.test(ep.path)) throw new Error(`bad route template ${ep.path}`);
  if (templated !== (ep.auth === "public")) throw new Error(`public routes are templates only`);
  if (ep.auth === "public" && (ep.method !== "GET" || ep.page === undefined)) {
    throw new Error("a public endpoint is a GET page");
  }
  // A page answers without the JSON checks, so only a public endpoint may have one.
  if (ep.page !== undefined && ep.auth !== "public")
    throw new Error("only a public endpoint is a page");
}

export function createApi(deps: {
  config: ApiConfig;
  sessions: Sessions;
  // The extension token's SHA-256 (config.ts loadExtensionTokenHash); null refuses the extension.
  extensionTokenSha256?: string | null;
  extra?: AnyEndpoint[];
  // Tests shorten the public POST's deadlines; the API uses PUBLIC_POST_DEADLINES.
  publicPostDeadlines?: { bodyMs: number; totalMs: number };
}) {
  const deadlines = deps.publicPostDeadlines ?? PUBLIC_POST_DEADLINES;
  const endpoints = [...authEndpoints(deps.config, deps.sessions), ...(deps.extra ?? [])];
  for (const ep of endpoints) checkPublic(ep);
  const tracer = trace.getTracer("@northstar/api");
  // Loopback names only, on the API's own port: a page that rebinds its own DNS name to
  // 127.0.0.1 still sends its own name as Host, and is refused.
  const ownHosts = new Set([`127.0.0.1:${deps.config.port}`, `localhost:${deps.config.port}`]);
  // The web app proxies /api/* with its own Host replaced by ours (Next's changeOrigin), and the
  // browser's Host moved to x-forwarded-host. That must be the web app's own host, or a page
  // whose name was rebound to 127.0.0.1 could reach the API through the proxy.
  const webHost = new URL(deps.config.webOrigin).host;

  return (req: IncomingMessage, res: ServerResponse): void => {
    void tracer.startActiveSpan("api.request", async (span) => {
      const method = req.method ?? "GET";
      span.setAttribute("http.request.method", method);
      try {
        const status = await handle(req, res, span);
        span.setAttribute("http.response.status_code", status);
      } catch (error) {
        // An error's name only: messages can quote input.
        span.setStatus({
          code: SpanStatusCode.ERROR,
          message: error instanceof Error ? error.name : "Error",
        });
        span.setAttribute("http.response.status_code", 500);
        if (!res.headersSent) {
          // The public POST's path answers with the public headers here too (ADR-0086 item 2).
          if (onPublicPost(req)) replyPublicJson(res, 500, { error: "internal" });
          else reply(res, 500, { error: "internal" });
        }
      } finally {
        span.end();
      }
    });
  };

  async function handle(req: IncomingMessage, res: ServerResponse, span: Span): Promise<number> {
    // The public POST's path answers its 421 with the public headers too (ADR-0086 item 2).
    const misdirected = () =>
      onPublicPost(req)
        ? replyPublicJson(res, 421, { error: "misdirected" })
        : reply(res, 421, { error: "misdirected" });
    if (!ownHosts.has(req.headers.host ?? "")) return misdirected();
    const forwarded = req.headers["x-forwarded-host"];
    if (forwarded !== undefined && forwarded !== webHost) return misdirected();
    // The query string never selects a route; a GET endpoint reads it as its input.
    const [path = "/", query = ""] = (req.url ?? "/").split("?", 2);
    const forPath = endpoints.filter((e) => e.path === path);
    // A public template only when no fixed route has this path; its token is never recorded.
    if (forPath.length === 0) {
      for (const e of endpoints) {
        if (e.auth !== "public") continue;
        const token = matchTemplate(e.path, path);
        if (token === null) continue;
        span.setAttribute("http.route", e.path);
        if (e.method !== req.method) return replyPublic(res, 404, "Not found");
        return handlePublic(e, token, res, span);
      }
      const under = endpoints.find(
        (e) => e.auth === "public" && path.startsWith(publicPrefix(e.path)),
      );
      if (under) {
        span.setAttribute("http.route", under.path);
        return replyPublic(res, 404, "Not found");
      }
    }
    if (forPath.length === 0) return reply(res, 404, { error: "not_found" });
    const ep = forPath.find((e) => e.method === req.method);
    // The public POST's path answers every refusal with the public headers (ADR-0086 item 2).
    if (!ep && forPath.some((e) => e.auth === "public")) {
      return replyPublicJson(res, 405, { error: "method_not_allowed" });
    }
    if (!ep) return reply(res, 405, { error: "method_not_allowed" });
    span.setAttribute("http.route", ep.path);
    if (ep.auth === "public") return handlePublicPost(ep, req, res, span);

    // The extension calls the API directly, from its own chrome-extension:// origin, whatever the
    // method.
    if (ep.auth === "extension" && !EXTENSION_ORIGIN.test(req.headers.origin ?? "")) {
      return reply(res, 403, { error: "forbidden_origin" });
    }
    if (ep.method === "POST") {
      // Browsers send Origin on every POST made with fetch or a form, and the web app's own
      // (through its /api proxy) carry the web origin. A POST without one isn't from Paul's
      // browser page, so it is refused too. A JSON content type can't be sent cross-site without
      // a preflight, which this API never answers.
      if (ep.auth !== "extension" && req.headers.origin !== deps.config.webOrigin) {
        return reply(res, 403, { error: "forbidden_origin" });
      }
      const type = req.headers["content-type"] ?? "";
      if (!/^application\/json(;|$)/.test(type)) {
        return reply(res, 415, { error: "unsupported_media_type" });
      }
    }

    // Each kind of credential opens only its own endpoints: the cookie isn't even read for an
    // extension endpoint, and the extension token is never checked for a session one.
    const session = ep.auth === "extension" ? null : liveSession(req.headers.cookie);
    if (ep.auth === "session" && session === null) {
      return reply(res, 401, { error: "unauthenticated" });
    }
    if (ep.auth === "extension") {
      // Wrong tokens share sign-in's limit: 5 a minute across both, then every try waits.
      if (deps.sessions.throttled()) {
        span.setAttribute("northstar.auth.outcome", "throttled");
        return reply(res, 429, { error: "throttled" });
      }
      const ok = extensionTokenOk(req.headers.authorization);
      span.setAttribute("northstar.auth.outcome", ok ? "extension_ok" : "extension_refused");
      if (!ok) {
        deps.sessions.recordFailure();
        return reply(res, 401, { error: "unauthenticated" });
      }
    }

    // A GET's input is its query string, checked by the endpoint's schema like a body.
    let raw: unknown = ep.method === "GET" ? Object.fromEntries(new URLSearchParams(query)) : {};
    if (ep.method === "POST") {
      const body = await readBody(req, ep.maxBodyBytes ?? MAX_BODY_BYTES);
      if (body === null) {
        // Not read to the end: answer now and close the connection.
        res.setHeader("connection", "close");
        return reply(res, 413, { error: "too_large" });
      }
      try {
        raw = body.length === 0 ? {} : JSON.parse(body);
      } catch {
        return reply(res, 400, { error: "invalid_json" });
      }
    }
    const input = ep.input.safeParse(raw);
    if (!input.success) {
      // Where the input is wrong, never what it was.
      const paths = input.error.issues.map((i) => i.path.join("."));
      return reply(res, 400, { error: "invalid_input", paths });
    }

    const result = await ep.handler(input.data, { session, span });
    const cookies = result.cookies ?? [];
    if (!result.ok) return reply(res, result.status, { error: result.error }, cookies);
    const output = ep.output.safeParse(result.body);
    if (!output.success) {
      span.setStatus({ code: SpanStatusCode.ERROR, message: "OutputSchemaMismatch" });
      return reply(res, 500, { error: "internal" });
    }
    if (ep.redirect !== undefined) {
      const path = ep.redirect(output.data);
      // Only a GET, and only to a plain path on the web origin: never another site.
      if (ep.method !== "GET" || !WEB_PATH.test(path)) {
        span.setStatus({ code: SpanStatusCode.ERROR, message: "RedirectRefused" });
        return reply(res, 500, { error: "internal" });
      }
      return redirect(res, `${deps.config.webOrigin}${path}`);
    }
    if (ep.binary !== undefined) {
      const payload = ep.binary(output.data);
      if (ep.method !== "GET" || !BINARY_IMAGE_TYPES.has(payload.contentType)) {
        span.setStatus({ code: SpanStatusCode.ERROR, message: "BinaryRefused" });
        return reply(res, 500, { error: "internal" });
      }
      return replyBinary(res, payload.contentType, payload.bytes, payload.cacheControl, cookies);
    }
    return reply(res, 200, output.data, cookies);
  }

  // A public page (NS-525, ADR-0081 items 6 and 8): no cookie read, no body, and every refusal the
  // same 404 (unknown, revoked, off, a malformed token), so nothing tells them apart.
  async function handlePublic(
    ep: AnyEndpoint,
    token: string,
    res: ServerResponse,
    span: Span,
  ): Promise<number> {
    const input = ep.input.safeParse({ token });
    if (!input.success) return replyPublic(res, 404, "Not found");
    let result: Awaited<ReturnType<AnyEndpoint["handler"]>>;
    try {
      result = await ep.handler(input.data, { session: null, span });
    } catch (error) {
      // Storage failing still answers with the public headers; only the error's class is kept.
      span.setStatus({
        code: SpanStatusCode.ERROR,
        message: error instanceof Error ? error.name : "Error",
      });
      return replyPublic(res, 500, "Something went wrong");
    }
    if (!result.ok) {
      return result.status === 429
        ? replyPublic(res, 429, "Too many requests")
        : replyPublic(res, 404, "Not found");
    }
    const output = ep.output.safeParse(result.body);
    const page = output.success && ep.page ? ep.page(output.data) : null;
    if (page === null || !(PAGE_TYPES as readonly string[]).includes(page.contentType)) {
      span.setStatus({ code: SpanStatusCode.ERROR, message: "PageRefused" });
      return replyPublic(res, 500, "Something went wrong");
    }
    return replyPublic(res, 200, page.text, page.contentType);
  }

  // The one public POST (NS-540, ADR-0086 item 2): no cookie read, no Origin check (any client
  // can set one, so it is no abuse control). Admission by the peer's address comes before a byte
  // of the body is read; over a limit the connection is closed unread. Every answer is JSON with
  // the public headers, and a refusal is a fixed code that never names anything from the file.
  async function handlePublicPost(
    ep: AnyEndpoint,
    req: IncomingMessage,
    res: ServerResponse,
    span: Span,
  ): Promise<number> {
    const release = ep.admit?.(req.socket.remoteAddress ?? "") ?? null;
    if (release === null) {
      res.setHeader("connection", "close");
      return replyPublicJson(res, 429, { error: "busy" });
    }
    // A stalled body is destroyed with an error, so readBody rejects and `finally` frees the place.
    const bodyTimer = setTimeout(() => req.destroy(new Error("body deadline")), deadlines.bodyMs);
    // A request still running at the end frees its place and is cut off; a hung handler's late
    // answer then goes nowhere, and its own release does nothing the second time.
    const totalTimer = setTimeout(() => {
      release();
      req.socket.destroy();
    }, deadlines.totalMs);
    try {
      if (!/^application\/json(;|$)/.test(req.headers["content-type"] ?? "")) {
        // Closed, so the unread body isn't drained after this request has freed its place.
        res.setHeader("connection", "close");
        return replyPublicJson(res, 415, { error: "bad_file" });
      }
      const body = await readBody(req, ep.maxBodyBytes ?? MAX_BODY_BYTES);
      clearTimeout(bodyTimer);
      if (body === null) {
        res.setHeader("connection", "close");
        return replyPublicJson(res, 413, { error: "bad_file" });
      }
      let raw: unknown;
      try {
        raw = JSON.parse(body);
      } catch {
        return replyPublicJson(res, 400, { error: "bad_file" });
      }
      const input = ep.input.safeParse(raw);
      if (!input.success) return replyPublicJson(res, 400, { error: "bad_file" });
      let result: Awaited<ReturnType<AnyEndpoint["handler"]>>;
      try {
        result = await ep.handler(input.data, { session: null, span });
      } catch (error) {
        span.setStatus({
          code: SpanStatusCode.ERROR,
          message: error instanceof Error ? error.name : "Error",
        });
        return replyPublicJson(res, 500, { error: "internal" });
      }
      if (!result.ok) return replyPublicJson(res, result.status, { error: result.error });
      const output = ep.output.safeParse(result.body);
      if (!output.success) {
        span.setStatus({ code: SpanStatusCode.ERROR, message: "OutputSchemaMismatch" });
        return replyPublicJson(res, 500, { error: "internal" });
      }
      return replyPublicJson(res, 200, output.data);
    } finally {
      clearTimeout(bodyTimer);
      clearTimeout(totalTimer);
      release();
    }
  }

  // Does the Bearer token hash to the configured extension token? Constant time.
  function extensionTokenOk(header: string | undefined): boolean {
    const hash = deps.extensionTokenSha256 ?? null;
    if (hash === null || header === undefined || !header.startsWith("Bearer ")) return false;
    const token = header.slice("Bearer ".length);
    return token.length > 0 && token.length <= MAX_BEARER && keyMatches(token, hash);
  }

  // The session token from the cookie, if it is a live session.
  function liveSession(header: string | undefined): string | null {
    for (const part of (header ?? "").split(";")) {
      const [name, value] = part.trim().split("=", 2);
      if (name === SESSION_COOKIE && value !== undefined && TOKEN.test(value)) {
        return deps.sessions.isLive(value) ? value : null;
      }
    }
    return null;
  }
}

// The body as text, or null when it passes the endpoint's limit.
function readBody(req: IncomingMessage, limit: number): Promise<string | null> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    const onData = (chunk: Buffer) => {
      size += chunk.length;
      if (size <= limit) {
        chunks.push(chunk);
        return;
      }
      // Stop reading at once: a client can't hold the connection by sending more.
      req.off("data", onData);
      req.pause();
      resolve(null);
    };
    req.on("data", onData);
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}

// A 303 to the web app. The request's URL may hold a one-time code, so no Referer carries it on.
function redirect(res: ServerResponse, location: string): number {
  res.statusCode = 303;
  res.setHeader("location", location);
  res.setHeader("cache-control", "no-store");
  res.setHeader("referrer-policy", "no-referrer");
  res.end();
  return 303;
}

function replyBinary(
  res: ServerResponse,
  contentType: string,
  bytes: Uint8Array,
  cacheControl = "private, max-age=86400",
  cookies: string[] = [],
): number {
  res.statusCode = 200;
  res.setHeader("content-type", contentType);
  res.setHeader("content-length", String(bytes.byteLength));
  res.setHeader("x-content-type-options", "nosniff");
  res.setHeader("cache-control", cacheControl);
  if (cookies.length > 0) res.setHeader("set-cookie", cookies);
  res.end(Buffer.from(bytes));
  return 200;
}

// A public answer (NS-525): ADR-0081 item 8's headers on every status, the page, its image and
// each refusal alike, never a cookie. A refusal's body is fixed words.
function replyPublic(
  res: ServerResponse,
  status: number,
  text: string,
  contentType = "text/plain; charset=utf-8",
): number {
  res.statusCode = status;
  for (const [name, value] of Object.entries(PUBLIC_CARD_HEADERS)) res.setHeader(name, value);
  res.setHeader("content-type", contentType);
  res.end(text);
  return status;
}

// The public POST's answers (NS-540): JSON with the public headers on every status, never a cookie.
function replyPublicJson(res: ServerResponse, status: number, body: unknown): number {
  return replyPublic(res, status, JSON.stringify(body), "application/json; charset=utf-8");
}

function reply(res: ServerResponse, status: number, body: unknown, cookies: string[] = []): number {
  res.statusCode = status;
  res.setHeader("content-type", "application/json; charset=utf-8");
  // Answers are about Paul's session: never cache them.
  res.setHeader("cache-control", "no-store");
  if (cookies.length > 0) res.setHeader("set-cookie", cookies);
  res.end(JSON.stringify(body));
  return status;
}
