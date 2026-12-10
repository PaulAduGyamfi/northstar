import { GOOGLE_READ_SCOPES, type SealedGoogleGrant } from "@northstar/db";
import type { CandidateId } from "@northstar/domain";
import { trace } from "@opentelemetry/api";
import { openGoogleGrant } from "../vault/google-grant.js";
import type { MasterKey } from "../vault/key.js";
import { inSpan, json, post, revokeAtGoogle, TOKEN_URL } from "./http.js";

// Using the stored read-only Google grant (NS-320, ADR-0040). The sealed refresh token is opened
// here and only here, sent only to Google's token and revoke endpoints, and never returned. A read
// gets a short-lived access token for one run, wrapped so it prints `[redacted]`. Google is called
// through the global `fetch`, never a port a caller passes in: a fetch-shaped port would see the
// refresh token (as for the draft writer, ADR-0025).

// The kill switch that pauses every read with the stored grant.
export const GOOGLE_READS_SUBSYSTEM = "google_reads";

const REDACTED = "[redacted]";

// An access token for one run of reads. Its value goes only into the reader's own token types
// (`new GmailAccess(...)`, `new CalendarAccess(...)` in packages/inbox) at the caller's wiring.
export class GoogleReadToken {
  readonly #value: string;
  constructor(value: string) {
    this.#value = value;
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

export type GoogleClient = { clientId: string; clientSecret: string };

// The `google` breaker around Google's token endpoint (NS-320 slice 3, ADR-0007), shaped like the
// stored breakers' own acquire and report: no answer, 429 and 5xx count against it.
export const GOOGLE_TOKEN_DEPENDENCY = "google";
export type BreakerDecision =
  | { allowed: true; probe: false }
  | { allowed: true; probe: true; probeToken: string }
  | { allowed: false };
export type TokenBreaker = {
  acquire: (dependency: string) => Promise<BreakerDecision>;
  report: (
    dependency: string,
    outcome: { ok: true } | { ok: false; error: string },
    probeToken: string | null,
  ) => Promise<void>;
};

export type GoogleReadPorts = {
  masterKey: MasterKey;
  client: GoogleClient;
  isOn: (subsystem: string) => Promise<boolean>;
  breaker: TokenBreaker;
  readSealed: (candidateId: CandidateId) => Promise<SealedGoogleGrant | null>;
  markBroken: (candidateId: CandidateId, grantId: string) => Promise<unknown>;
};

export type ReadAccess =
  | { kind: "ok"; token: GoogleReadToken }
  // The `google_reads` switch is off: nothing was asked.
  | { kind: "paused" }
  // No grant, or one Google already refused.
  | { kind: "not_connected" }
  // Google refused the grant now (`invalid_grant`), or it holds other scopes: marked broken.
  | { kind: "broken" }
  // The sealed copy doesn't open (another master key, or changed).
  | { kind: "unreadable" }
  // Google refused the reads client itself (`invalid_client`, `unauthorized_client`): a deleted
  // client or a wrong secret in the settings file. The grant isn't to blame, so it isn't marked
  // broken; reconnecting can't fix it, only the client's settings can.
  | { kind: "client_refused" }
  // Google didn't answer usefully; a later run tries again.
  | { kind: "unavailable" }
  // The `google` breaker is open: nothing was asked; a later run tries again.
  | { kind: "held_back" };

// Exactly the two read scopes, in any order; anything else is a grant we don't use.
export function isReadOnlyGrant(scope: unknown): boolean {
  if (typeof scope !== "string") return false;
  const got = scope.split(/\s+/).filter((s) => s !== "");
  return (
    got.length === GOOGLE_READ_SCOPES.length && GOOGLE_READ_SCOPES.every((s) => got.includes(s))
  );
}

// A short-lived access token from the stored grant, for one run of reads.
export async function googleReadAccess(
  ports: GoogleReadPorts,
  candidateId: CandidateId,
): Promise<ReadAccess> {
  return inSpan("google.read_access", async (): Promise<ReadAccess> => {
    if (!(await ports.isOn(GOOGLE_READS_SUBSYSTEM))) return { kind: "paused" };
    const sealed = await ports.readSealed(candidateId);
    if (sealed === null) return { kind: "not_connected" };
    const opened = openGoogleGrant(ports.masterKey, candidateId, sealed);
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
    // Only Google's own failures count against the breaker: no answer, 429 or 5xx. A refusal is
    // Google answering.
    const failed = res === null || res.status === 429 || res.status >= 500;
    // A report that can't be written never throws the answer away: Google already issued the
    // token, so the pass goes on (as the Gmail client's guard does). Only the error's class goes
    // on the span.
    try {
      await ports.breaker.report(
        GOOGLE_TOKEN_DEPENDENCY,
        failed
          ? { ok: false, error: res === null ? "NoAnswer" : `Http${res.status}` }
          : { ok: true },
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
    // An answer that doesn't list its scopes is never used; a later run asks again.
    if (typeof body.scope !== "string") return { kind: "unavailable" };
    // A grant that now holds any other scope is never used, and Google is asked to revoke it at
    // once, since its stored copy could do more than read (ADR-0040 item 1).
    if (!isReadOnlyGrant(body.scope)) {
      await revokeAtGoogle(opened.value.reveal());
      await ports.markBroken(candidateId, sealed.grantId);
      return { kind: "broken" };
    }
    return { kind: "ok", token: new GoogleReadToken(body.access_token) };
  });
}

export type RevokePorts = {
  masterKey: MasterKey;
  // The candidate's grant even when it is broken, so a broken grant is still revoked at Google.
  readSealedForRevoke: (candidateId: CandidateId) => Promise<SealedGoogleGrant | null>;
  // Deletes that one grant's sealed copy; `revoked` says whether Google confirmed.
  deleteGrant: (
    candidateId: CandidateId,
    grantId: string,
    revoked: boolean,
  ) => Promise<{ deleted: boolean }>;
};

// Disconnect (ADR-0040 item 4): ask Google to revoke, then delete that grant's sealed copy either
// way. A grant a reconnect saved in the meantime is left alone.
export async function revokeGoogleGrant(
  ports: RevokePorts,
  candidateId: CandidateId,
): Promise<{ deleted: boolean; revoked: boolean }> {
  return inSpan("google.revoke", async (s) => {
    const sealed = await ports.readSealedForRevoke(candidateId);
    if (sealed === null) return { deleted: false, revoked: false };
    const opened = openGoogleGrant(ports.masterKey, candidateId, sealed);
    const revoked = opened.ok ? await revokeAtGoogle(opened.value.reveal()) : false;
    const { deleted } = await ports.deleteGrant(candidateId, sealed.grantId, revoked);
    s.setAttributes({ "google.revoked": revoked, "google.deleted": deleted });
    return { deleted, revoked };
  });
}
