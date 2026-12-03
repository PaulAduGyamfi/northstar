import { GOOGLE_READ_SCOPES, type SealedGoogleGrant } from "@northstar/db";
import type { CandidateId } from "@northstar/domain";
import { trace } from "@opentelemetry/api";
import { openGoogleGrant } from "../vault/google-grant.js";
import type { MasterKey } from "../vault/key.js";

// Using the stored read-only Google grant (NS-320, ADR-0040). The sealed refresh token is opened
// here and only here, sent only to Google's token and revoke endpoints, and never returned. A read
// gets a short-lived access token for one run, wrapped so it prints `[redacted]`. Google is called
// through the global `fetch`, never a port a caller passes in: a fetch-shaped port would see the
// refresh token (as for the draft writer, ADR-0025).

const TOKEN_URL = "https://oauth2.googleapis.com/token";
const REVOKE_URL = "https://oauth2.googleapis.com/revoke";
const TIMEOUT_MS = 20_000;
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

export type GoogleReadPorts = {
  masterKey: MasterKey;
  client: GoogleClient;
  isOn: (subsystem: string) => Promise<boolean>;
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
  // Google didn't answer usefully; a later run tries again.
  | { kind: "unavailable" };

const span = (name: string, attrs: Record<string, string>) => {
  const s = trace.getTracer("@northstar/gateways").startSpan(name);
  s.setAttributes(attrs);
  return s;
};

async function post(url: string, body: URLSearchParams): Promise<Response | null> {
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

const json = async (res: Response): Promise<Record<string, unknown>> => {
  try {
    const parsed: unknown = await res.json();
    return typeof parsed === "object" && parsed !== null ? (parsed as Record<string, unknown>) : {};
  } catch {
    return {};
  }
};

// Exactly the two read scopes, in any order; anything else is a grant we don't use.
export function isReadOnlyGrant(scope: unknown): boolean {
  if (typeof scope !== "string") return false;
  const got = scope.split(/\s+/).filter((s) => s !== "");
  return (
    got.length === GOOGLE_READ_SCOPES.length && GOOGLE_READ_SCOPES.every((s) => got.includes(s))
  );
}

// Asks Google to revoke a refresh token. True when Google confirms, or says it already forgot it
// (400 `invalid_token`).
async function revokeAtGoogle(refreshToken: string): Promise<boolean> {
  const res = await post(REVOKE_URL, new URLSearchParams({ token: refreshToken }));
  if (res === null) return false;
  return res.status === 200 || (res.status === 400 && (await json(res)).error === "invalid_token");
}

// Runs `fn` in a span that always ends, with the outcome or the error's class name: never a
// token, scope list or grant bytes.
async function inSpan<R extends object>(
  name: string,
  fn: (s: ReturnType<typeof span>) => Promise<R>,
): Promise<R> {
  const s = span(name, {});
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
    const res = await post(
      TOKEN_URL,
      new URLSearchParams({
        grant_type: "refresh_token",
        client_id: ports.client.clientId,
        client_secret: ports.client.clientSecret,
        refresh_token: opened.value.reveal(),
      }),
    );
    if (res === null) return { kind: "unavailable" };
    const body = await json(res);
    if (res.status === 400 && body.error === "invalid_grant") {
      await ports.markBroken(candidateId, sealed.grantId);
      return { kind: "broken" };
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
