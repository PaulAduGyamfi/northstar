import type { Span } from "@opentelemetry/api";
import type { z } from "zod";

// The one endpoint pattern (ADR-0005: typed REST with Zod). The server parses the body with
// `input` before the handler runs and checks the handler's body against `output` before it is
// sent, so neither side of an endpoint can drift from its schema.

export type Context = {
  // The session token from the cookie when it is live, else null.
  session: string | null;
  // The request's span, for attributes such as the sign-in outcome.
  span: Span;
};

// Cookies are part of the result so handlers stay plain functions with no response object.
export type Result<O> =
  | { ok: true; body: O; cookies?: string[] }
  | {
      ok: false;
      status: 400 | 401 | 403 | 404 | 409 | 422 | 429 | 503;
      error: string;
      cookies?: string[];
    };

export type Endpoint<I = unknown, O = unknown> = {
  method: "GET" | "POST";
  path: string;
  // "session": refused with 401 before the body is read unless Paul is signed in.
  // "extension": the same, unless the request carries the extension's own token (NS-128). The two
  // never stand in for each other.
  // "public" (NS-525, ADR-0081 item 6): only `public-card.ts`'s GETs and (NS-540, ADR-0086 item 2)
  // `public-dna.ts`'s one POST, a test pins both. No session is read. A GET's path holds one
  // `:token` segment and every refusal is the same public 404.
  auth: "none" | "session" | "extension" | "public";
  // The largest body this endpoint reads, in bytes (server.ts's MAX_BODY_BYTES when unset).
  maxBodyBytes?: number;
  input: z.ZodType<I>;
  output: z.ZodType<O>;
  handler: (input: I, ctx: Context) => Promise<Result<O>>;
  // A GET Google sends the browser back to (NS-320): its checked body becomes a 303 to this path
  // on the web app's own origin. Only a plain path is ever sent; never a URL from the request.
  redirect?: (body: O) => string;
  // A GET that returns raw raster image bytes (e.g. a cached company logo) instead of JSON.
  binary?: (body: O) => { contentType: string; bytes: Uint8Array; cacheControl?: string };
  // The one public POST's admission (NS-540, ADR-0086 items 2 and 5), asked with the peer's address
  // before any byte of the body is read: a release to call when the request ends, or null to
  // refuse it with 429. Only that POST may have one.
  admit?: (peerAddress: string) => (() => void) | null;
  // A public GET that answers a page or an image as text (NS-525), sent with the public headers.
  page?: (body: O) => { contentType: PageType; text: string };
};

// The only kinds a public page may answer.
export const PAGE_TYPES = ["text/html; charset=utf-8", "image/svg+xml"] as const;
export type PageType = (typeof PAGE_TYPES)[number];

// Keeps the input and output types tied to their schemas at each definition.
export function endpoint<I, O>(e: Endpoint<I, O>): Endpoint<I, O> {
  return e;
}

// For the server's list of endpoints, where each has its own I and O.
// biome-ignore lint/suspicious/noExplicitAny: the list holds endpoints of different types; each is checked where it is defined.
export type AnyEndpoint = Endpoint<any, any>;
