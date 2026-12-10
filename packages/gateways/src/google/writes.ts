import { randomUUID } from "node:crypto";
import { GOOGLE_WRITE_SCOPES, type SealedGoogleWriteGrant, type SealedSecret } from "@northstar/db";
import type { CandidateId } from "@northstar/domain";
import { trace } from "@opentelemetry/api";
import { openGoogleWriteGrant, sealGoogleWriteGrant } from "../vault/google-write-grant.js";
import type { MasterKey } from "../vault/key.js";
import { VaultSecret } from "../vault/secret.js";
import { inSpan, json, post, revokeAtGoogle, TOKEN_URL } from "./http.js";
import { GOOGLE_TOKEN_DEPENDENCY, type GoogleClient, type TokenBreaker } from "./reads.js";

// The stored Google write grant (NS-415, ADR-0052): connecting it, swapping it for a short-lived
// access token, and Disconnect. It is the read grant's twin (reads.ts, connect.ts) over its own
// table, seal domain, OAuth client and kill switch, so neither grant can stand in for the other.
// The refresh token is opened here and only here, sent only to Google's token and revoke
// endpoints, and never returned. The access token leaves this file only as a `GoogleWriteToken`,
// which nothing but src/mail/stored.ts and src/calendar/stored.ts unwrap, straight into the
// writers' own token types (the boundary test). The package entry exports its connect, revoke and
// consent pieces, never `googleWriteAccess`, `GoogleWriteToken` or the seal and open functions.

// The kill switch that pauses every use of the stored write grant (ADR-0052 item 3).
export const GOOGLE_WRITES_SUBSYSTEM = "google_writes";

const REDACTED = "[redacted]";
const AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth";

// An access token for one pass of writes, with the scopes Google's answer listed. Prints a mask.
export class GoogleWriteToken {
  readonly #value: string;
  readonly scopes: readonly string[];
  constructor(value: string, scopes: readonly string[]) {
    this.#value = value;
    this.scopes = [...scopes];
  }
  value(): string {
    return this.#value;
  }
  toString(): string {
    return REDACTED;
  }
  toJSON(): string {
    return REDACTED;
  }
  [Symbol.for("nodejs.util.inspect.custom")](): string {
    return REDACTED;
  }
}

// Exactly the two write scopes, in any order; anything else is a grant we don't use.
export function isWriteOnlyGrant(scope: unknown): boolean {
  if (typeof scope !== "string") return false;
  const got = scope.split(/\s+/).filter((s) => s !== "");
  return (
    got.length === GOOGLE_WRITE_SCOPES.length && GOOGLE_WRITE_SCOPES.every((s) => got.includes(s))
  );
}

// The consent link for exactly the two write scopes, on the write grant's own client. As for the
// read grant, `include_granted_scopes` is never sent, so no other grant's scopes can ride along.
export function googleWriteConsentUrl(
  client: GoogleClient,
  at: { redirectUri: string; state: string; codeChallenge: string },
): string {
  const url = new URL(AUTH_URL);
  url.search = new URLSearchParams({
    client_id: client.clientId,
    redirect_uri: at.redirectUri,
    response_type: "code",
    scope: GOOGLE_WRITE_SCOPES.join(" "),
    code_challenge: at.codeChallenge,
    code_challenge_method: "S256",
    state: at.state,
    access_type: "offline",
    prompt: "consent",
  }).toString();
  return url.toString();
}

export type WriteConnectPorts = {
  masterKey: MasterKey;
  client: GoogleClient;
  // Stores the sealed grant under the id it was sealed for; refused while one is stored.
  save: (
    candidateId: CandidateId,
    grantId: string,
    sealed: SealedSecret,
  ) => Promise<{ saved: boolean }>;
};

// The read grant's connect outcomes, for the same callback page.
export type WriteConnectOutcome =
  | { kind: "connected" }
  | { kind: "refused" }
  | { kind: "client_refused" }
  | { kind: "wrong_scopes" }
  | { kind: "no_refresh_token" }
  | { kind: "already_connected" }
  | { kind: "unavailable" };

// Swaps the callback's code for the write grant, checks it holds exactly the two write scopes and
// stores it sealed; anything else is revoked at once, so no grant stays live that nothing holds.
export async function finishGoogleWriteConnect(
  ports: WriteConnectPorts,
  candidateId: CandidateId,
  at: { code: string; codeVerifier: string; redirectUri: string },
): Promise<WriteConnectOutcome> {
  return inSpan("google.write_connect", async (): Promise<WriteConnectOutcome> => {
    const res = await post(
      TOKEN_URL,
      new URLSearchParams({
        grant_type: "authorization_code",
        code: at.code,
        code_verifier: at.codeVerifier,
        redirect_uri: at.redirectUri,
        client_id: ports.client.clientId,
        client_secret: ports.client.clientSecret,
      }),
    );
    if (res === null) return { kind: "unavailable" };
    const body = await json(res);
    if (res.status === 400 && body.error === "invalid_grant") return { kind: "refused" };
    if (res.status === 400 || res.status === 401) return { kind: "client_refused" };
    if (res.status !== 200) return { kind: "unavailable" };
    const refresh = typeof body.refresh_token === "string" ? body.refresh_token : "";
    const access = typeof body.access_token === "string" ? body.access_token : "";
    if (!isWriteOnlyGrant(body.scope)) {
      await revokeAny(refresh, access);
      return { kind: "wrong_scopes" };
    }
    if (refresh === "") {
      await revokeAny(refresh, access);
      return { kind: "no_refresh_token" };
    }
    const grantId = randomUUID();
    let saved: boolean;
    try {
      const sealed = sealGoogleWriteGrant(
        ports.masterKey,
        candidateId,
        grantId,
        new VaultSecret(refresh),
      );
      ({ saved } = await ports.save(candidateId, grantId, sealed));
    } catch (error) {
      await revokeAtGoogle(refresh);
      throw error;
    }
    if (!saved) {
      await revokeAtGoogle(refresh);
      return { kind: "already_connected" };
    }
    return { kind: "connected" };
  });
}

async function revokeAny(refresh: string, access: string): Promise<void> {
  const token = refresh !== "" ? refresh : access;
  if (token !== "") await revokeAtGoogle(token);
}

export type GoogleWritePorts = {
  masterKey: MasterKey;
  client: GoogleClient;
  isOn: (subsystem: string) => Promise<boolean>;
  breaker: TokenBreaker;
  readSealed: (candidateId: CandidateId) => Promise<SealedGoogleWriteGrant | null>;
  markBroken: (candidateId: CandidateId, grantId: string) => Promise<unknown>;
};

// The read grant's access outcomes (reads.ts' ReadAccess), for the write grant.
export type WriteAccess =
  | { kind: "ok"; token: GoogleWriteToken }
  | { kind: "paused" }
  | { kind: "not_connected" }
  | { kind: "broken" }
  | { kind: "unreadable" }
  | { kind: "client_refused" }
  | { kind: "unavailable" }
  | { kind: "held_back" };

// A short-lived access token from the stored write grant, for one pass of writes. Paused while
// `google_writes` is off, and held back by the shared `google` breaker on Google's token endpoint.
export async function googleWriteAccess(
  ports: GoogleWritePorts,
  candidateId: CandidateId,
): Promise<WriteAccess> {
  return inSpan("google.write_access", async (span): Promise<WriteAccess> => {
    const access = await swap(ports, candidateId);
    span.setAttribute("google.write_access", access.kind);
    return access;
  });
}

async function swap(ports: GoogleWritePorts, candidateId: CandidateId): Promise<WriteAccess> {
  if (!(await ports.isOn(GOOGLE_WRITES_SUBSYSTEM))) return { kind: "paused" };
  const sealed = await ports.readSealed(candidateId);
  if (sealed === null) return { kind: "not_connected" };
  const opened = openGoogleWriteGrant(ports.masterKey, candidateId, sealed);
  if (!opened.ok) return { kind: "unreadable" };
  const decision = await ports.breaker.acquire(GOOGLE_TOKEN_DEPENDENCY);
  if (!decision.allowed) return { kind: "held_back" };
  const probeToken = decision.probe ? decision.probeToken : null;
  const res = await post(
    TOKEN_URL,
    new URLSearchParams({
      grant_type: "refresh_token",
      client_id: ports.client.clientId,
      client_secret: ports.client.clientSecret,
      refresh_token: opened.value.reveal(),
    }),
  );
  // Only Google's own failures count against the breaker: no answer, 429 or 5xx.
  const failed = res === null || res.status === 429 || res.status >= 500;
  try {
    await ports.breaker.report(
      GOOGLE_TOKEN_DEPENDENCY,
      failed ? { ok: false, error: res === null ? "NoAnswer" : `Http${res.status}` } : { ok: true },
      probeToken,
    );
  } catch (error) {
    trace
      .getActiveSpan()
      ?.setAttribute(
        "northstar.google.breaker_report_error",
        error instanceof Error ? error.name : "UnknownError",
      );
  }
  if (res === null) return { kind: "unavailable" };
  const body = await json(res);
  if (res.status === 400 && body.error === "invalid_grant") {
    await ports.markBroken(candidateId, sealed.grantId);
    return { kind: "broken" };
  }
  if (
    (res.status === 400 || res.status === 401) &&
    (body.error === "invalid_client" || body.error === "unauthorized_client")
  ) {
    return { kind: "client_refused" };
  }
  if (res.status !== 200 || typeof body.access_token !== "string" || body.access_token === "") {
    return { kind: "unavailable" };
  }
  // An answer that doesn't list its scopes is never used; a later pass asks again.
  if (typeof body.scope !== "string") return { kind: "unavailable" };
  // A grant that now holds any other scope is never used and is revoked at once (ADR-0052 item 1).
  if (!isWriteOnlyGrant(body.scope)) {
    await revokeAtGoogle(opened.value.reveal());
    await ports.markBroken(candidateId, sealed.grantId);
    return { kind: "broken" };
  }
  const scopes = body.scope.split(/\s+/).filter((s) => s !== "");
  return { kind: "ok", token: new GoogleWriteToken(body.access_token, scopes) };
}

export type WriteRevokePorts = {
  masterKey: MasterKey;
  // The candidate's write grant even when it is broken, so it is still revoked at Google.
  readSealedForRevoke: (candidateId: CandidateId) => Promise<SealedGoogleWriteGrant | null>;
  deleteGrant: (
    candidateId: CandidateId,
    grantId: string,
    revoked: boolean,
  ) => Promise<{ deleted: boolean }>;
};

// Disconnect (ADR-0052 item 6): ask Google to revoke, then delete that grant's sealed copy either
// way. A grant a reconnect saved in the meantime is left alone.
export async function revokeGoogleWriteGrant(
  ports: WriteRevokePorts,
  candidateId: CandidateId,
): Promise<{ deleted: boolean; revoked: boolean }> {
  return inSpan("google.write_revoke", async (s) => {
    const sealed = await ports.readSealedForRevoke(candidateId);
    if (sealed === null) return { deleted: false, revoked: false };
    const opened = openGoogleWriteGrant(ports.masterKey, candidateId, sealed);
    const revoked = opened.ok ? await revokeAtGoogle(opened.value.reveal()) : false;
    const { deleted } = await ports.deleteGrant(candidateId, sealed.grantId, revoked);
    s.setAttributes({ "google.revoked": revoked, "google.deleted": deleted });
    return { deleted, revoked };
  });
}
