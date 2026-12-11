import { createHash, randomBytes } from "node:crypto";
import type { GoogleGrantStatus } from "@northstar/db";
import { z } from "zod";
import { type AnyEndpoint, endpoint } from "./endpoint.js";

// Settings → "Gmail and Calendar" (NS-320 slice 2, ADR-0040): connect once, disconnect. Connect
// needs Paul's session and gives a Google link; Google sends the browser back to the API's own
// loopback callback, which has no session (the cookie is on the web app's name), so it is checked
// by the `state` alone: random, issued only to a signed-in Connect, used once, for 10 minutes.
// The code is swapped inside packages/gateways (bin.ts binds the ports), so no token passes
// through this file. Spans carry an outcome code only: never a code, state, verifier or token.

export const CONNECT_TTL_MS = 10 * 60_000;
// The callback's own path; Google is told the full loopback address (ADR-0040 item 1).
export const CALLBACK_PATH = "/auth/google/callback";
// The write grant's callback (NS-415, ADR-0052): its own path and its own pending store, so a
// state issued for one grant never finishes the other.
export const WRITES_CALLBACK_PATH = "/auth/google/writes/callback";

// Which stored grant a set of endpoints connects: the read grant (NS-320) or the write grant
// (NS-415). Both answer on Settings → "Gmail and Calendar", each under its own query key.
export type GrantRoutes = {
  settingsPath: string;
  callbackPath: string;
  resultKey: "result" | "writes";
  outcome: string;
};
export const READ_ROUTES: GrantRoutes = {
  settingsPath: "/settings/google",
  callbackPath: CALLBACK_PATH,
  resultKey: "result",
  outcome: "northstar.google.connect",
};
export const WRITE_ROUTES: GrantRoutes = {
  settingsPath: "/settings/google/writes",
  callbackPath: WRITES_CALLBACK_PATH,
  resultKey: "writes",
  outcome: "northstar.google.write_connect",
};

const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");
const base64url = (b: Buffer) => b.toString("base64url");

// The consent waiting for Google's answer, in memory: a restart forgets it, which only means Paul
// clicks Connect again. Only the state's SHA-256 is the key.
export function createPendingConsents(now: () => number) {
  const live = new Map<string, { codeVerifier: string; expiresAt: number }>();
  return {
    issue(): { state: string; codeChallenge: string } {
      // One consent waits at a time: a newer Connect makes any earlier link stop working, so two
      // tabs can't both finish and revoke each other's grant (one grant per account and app).
      live.clear();
      const state = base64url(randomBytes(32));
      const codeVerifier = base64url(randomBytes(32));
      live.set(sha256(state), { codeVerifier, expiresAt: now() + CONNECT_TTL_MS });
      return {
        state,
        codeChallenge: base64url(createHash("sha256").update(codeVerifier).digest()),
      };
    },
    // The verifier for a live state, used up whatever happens next.
    consume(state: string): string | null {
      const key = sha256(state);
      const found = live.get(key);
      live.delete(key);
      return found !== undefined && now() < found.expiresAt ? found.codeVerifier : null;
    },
    keys(): string[] {
      return [...live.keys()];
    },
  };
}

export type PendingConsents = ReturnType<typeof createPendingConsents>;

// What the gateway's connect step answered (ConnectOutcome's kinds in packages/gateways).
export type FinishKind =
  | "connected"
  | "refused"
  | "client_refused"
  | "wrong_scopes"
  | "no_refresh_token"
  | "already_connected"
  | "unavailable";

export type GoogleConnectPorts = {
  // Both the grant's own client (GOOGLE_READS_ or GOOGLE_WRITES_OAUTH_CLIENT_*) and the vault key
  // file are set.
  canConnect: boolean;
  status: () => Promise<GoogleGrantStatus>;
  consentUrl: (at: { redirectUri: string; state: string; codeChallenge: string }) => string;
  finish: (at: { code: string; codeVerifier: string; redirectUri: string }) => Promise<FinishKind>;
  // Revokes at Google and deletes the stored grant (revokeGoogleGrant); null when the vault key
  // can't be loaded, so nothing can be opened to revoke.
  disconnect: () => Promise<{ deleted: boolean; revoked: boolean } | null>;
  // Its own store per grant, never shared.
  pending: PendingConsents;
  // The API's own loopback callback for this grant, e.g. http://127.0.0.1:8787/auth/google/callback.
  redirectUri: string;
  // The write grant only (NS-428): how many approved replies and prep plans wait to be written,
  // so the page can say what connecting would put in place. Unbound for the read grant.
  waiting?: () => Promise<{ replies: number; plans: number }>;
};

// What the page is told after Google sends Paul back: fixed codes the web app words.
export const CALLBACK_RESULTS = [
  "connected",
  "declined",
  "expired",
  "wrong_scopes",
  "try_again",
  "unavailable",
  "not_set_up",
  "check_setup",
  "failed",
] as const;
export type CallbackResult = (typeof CALLBACK_RESULTS)[number];

const FROM_FINISH: Record<FinishKind, CallbackResult> = {
  connected: "connected",
  refused: "expired",
  client_refused: "check_setup",
  wrong_scopes: "wrong_scopes",
  no_refresh_token: "try_again",
  already_connected: "try_again",
  unavailable: "unavailable",
};

const Status = z.object({
  canConnect: z.boolean(),
  status: z.enum(["not_connected", "connected", "broken"]),
  // When it was connected (ISO time), for the page to say in words; null when not connected.
  connectedAt: z.string().nullable(),
  // Approved replies and prep plans waiting to be written (the write grant only, NS-428); null
  // when not asked or the read failed, so a failed count never hides the grant's state.
  waiting: z
    .object({ replies: z.number().int().min(0), plans: z.number().int().min(0) })
    .nullable(),
});

// Google's callback carries more keys (scope, authuser, prompt…); only these three are read. No
// length caps: a refused shape would answer JSON on 127.0.0.1 instead of sending Paul back, and
// the state is only hashed, the code only sent to Google.
const Callback = z.object({
  state: z.string().optional(),
  code: z.string().optional(),
  error: z.string().optional(),
});

export function googleConnectEndpoints(
  deps: GoogleConnectPorts,
  routes: GrantRoutes = READ_ROUTES,
): AnyEndpoint[] {
  const OUTCOME = routes.outcome;
  const read = endpoint({
    method: "GET",
    path: routes.settingsPath,
    auth: "session",
    input: z.object({}),
    output: Status,
    handler: async () => {
      const s = await deps.status();
      const waiting = deps.waiting ? await deps.waiting().catch(() => null) : null;
      return {
        ok: true,
        body: {
          canConnect: deps.canConnect,
          status: !s.connected ? "not_connected" : s.broken ? "broken" : "connected",
          connectedAt: s.connected ? s.connectedAt.toISOString() : null,
          waiting,
        },
      };
    },
  });

  const connect = endpoint({
    method: "POST",
    path: `${routes.settingsPath}/connect`,
    auth: "session",
    input: z.object({}),
    output: z.object({ url: z.string() }),
    handler: async (_input, { span }) => {
      if (!deps.canConnect) {
        span.setAttribute(OUTCOME, "not_set_up");
        return { ok: false, status: 503, error: "not_set_up" };
      }
      // A reconnect revokes and deletes the old grant first (ADR-0040 item 4): Google keeps one
      // grant per account and app, so revoking the old token later would end the new one too.
      const old = await deps.disconnect();
      if (old === null) {
        span.setAttribute(OUTCOME, "not_set_up");
        return { ok: false, status: 503, error: "not_set_up" };
      }
      // Google didn't confirm the old grant is gone: the copy is deleted, but say so before
      // anything else, so Paul removes it in his Google account; the next Connect goes on.
      if (old.deleted && !old.revoked) {
        span.setAttribute(OUTCOME, "old_revoke_failed");
        return { ok: false, status: 409, error: "revoke_failed" };
      }
      const { state, codeChallenge } = deps.pending.issue();
      span.setAttribute(OUTCOME, old.deleted ? "started_after_disconnect" : "started");
      return {
        ok: true,
        body: { url: deps.consentUrl({ redirectUri: deps.redirectUri, state, codeChallenge }) },
      };
    },
  });

  const callback = endpoint({
    method: "GET",
    path: routes.callbackPath,
    auth: "none",
    input: Callback,
    output: z.object({ result: z.enum(CALLBACK_RESULTS) }),
    redirect: ({ result }) => `/settings/google?${routes.resultKey}=${result}`,
    handler: async ({ state, code, error }, { span }) => {
      const done = (result: CallbackResult) => {
        span.setAttribute(OUTCOME, result);
        return { ok: true as const, body: { result } };
      };
      // The state first: without a live one nothing else is looked at.
      const codeVerifier = state === undefined ? null : deps.pending.consume(state);
      if (codeVerifier === null) return done("expired");
      if (error !== undefined) return done("declined");
      if (code === undefined || code === "") return done("expired");
      if (!deps.canConnect) return done("not_set_up");
      try {
        const kind = await deps.finish({ code, codeVerifier, redirectUri: deps.redirectUri });
        return done(FROM_FINISH[kind]);
      } catch (e) {
        span.setAttribute("northstar.google.error", e instanceof Error ? e.name : "Error");
        return done("failed");
      }
    },
  });

  const disconnect = endpoint({
    method: "POST",
    path: `${routes.settingsPath}/disconnect`,
    auth: "session",
    input: z.object({}),
    output: z.object({ result: z.enum(["disconnected", "revoke_failed", "not_connected"]) }),
    handler: async (_input, { span }) => {
      const r = await deps.disconnect();
      if (r === null) {
        span.setAttribute(OUTCOME, "not_set_up");
        return { ok: false, status: 503, error: "not_set_up" };
      }
      const result = !r.deleted ? "not_connected" : r.revoked ? "disconnected" : "revoke_failed";
      span.setAttribute(OUTCOME, result);
      return { ok: true, body: { result } };
    },
  });

  return [read, connect, callback, disconnect];
}
