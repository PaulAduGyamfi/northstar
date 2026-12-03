import { randomUUID } from "node:crypto";
import { GOOGLE_READ_SCOPES, type SealedSecret } from "@northstar/db";
import type { CandidateId } from "@northstar/domain";
import { sealGoogleGrant } from "../vault/google-grant.js";
import type { MasterKey } from "../vault/key.js";
import { VaultSecret } from "../vault/secret.js";
import { inSpan, json, post, revokeAtGoogle, TOKEN_URL } from "./http.js";
import { type GoogleClient, isReadOnlyGrant } from "./reads.js";

// Connecting Gmail and Calendar once (NS-320 slice 2, ADR-0040 items 1, 2 and 4): the consent
// link, and the callback's code swapped for a refresh token here, inside the gateway, so the token
// never reaches the API. It is sealed at once and stored; the access token is dropped.

const AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth";

// The consent link for exactly the two read scopes. `access_type=offline` and `prompt=consent`
// make Google give a refresh token every time; `include_granted_scopes` is never sent, so an older
// grant's scopes can't ride along (ADR-0040 item 1).
export function googleConsentUrl(
  client: GoogleClient,
  at: { redirectUri: string; state: string; codeChallenge: string },
): string {
  const url = new URL(AUTH_URL);
  url.search = new URLSearchParams({
    client_id: client.clientId,
    redirect_uri: at.redirectUri,
    response_type: "code",
    scope: GOOGLE_READ_SCOPES.join(" "),
    code_challenge: at.codeChallenge,
    code_challenge_method: "S256",
    state: at.state,
    access_type: "offline",
    prompt: "consent",
  }).toString();
  return url.toString();
}

export type ConnectPorts = {
  masterKey: MasterKey;
  client: GoogleClient;
  // Stores the sealed grant under the id it was sealed for; refused while one is stored.
  save: (
    candidateId: CandidateId,
    grantId: string,
    sealed: SealedSecret,
  ) => Promise<{ saved: boolean }>;
};

export type ConnectOutcome =
  // Stored: reads can use it.
  | { kind: "connected" }
  // Google refused the code (used or expired).
  | { kind: "refused" }
  // Google refused Northstar's sign-in app itself (a wrong secret or redirect): a setup mistake.
  | { kind: "client_refused" }
  // The grant wasn't exactly the two read scopes: revoked at Google, nothing stored.
  | { kind: "wrong_scopes" }
  // No refresh token came back: revoked at Google, nothing stored.
  | { kind: "no_refresh_token" }
  // Another connect stored a grant meanwhile: this one is revoked, nothing more stored.
  | { kind: "already_connected" }
  // Google didn't answer usefully; nothing stored.
  | { kind: "unavailable" };

// Swaps the callback's code (with its PKCE verifier) for a grant, checks it and stores it sealed.
export async function finishGoogleConnect(
  ports: ConnectPorts,
  candidateId: CandidateId,
  at: { code: string; codeVerifier: string; redirectUri: string },
): Promise<ConnectOutcome> {
  return inSpan("google.connect", async (): Promise<ConnectOutcome> => {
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
    // Any other 400 or 401 (invalid_client, redirect_uri_mismatch…) won't pass on a retry.
    if (res.status === 400 || res.status === 401) return { kind: "client_refused" };
    if (res.status !== 200) return { kind: "unavailable" };
    const refresh = typeof body.refresh_token === "string" ? body.refresh_token : "";
    const access = typeof body.access_token === "string" ? body.access_token : "";
    // The grant decides, not the request: anything but exactly the two read scopes is revoked at
    // once, so no wider grant stays live at Google.
    if (!isReadOnlyGrant(body.scope)) {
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
      const sealed = sealGoogleGrant(
        ports.masterKey,
        candidateId,
        grantId,
        new VaultSecret(refresh),
      );
      ({ saved } = await ports.save(candidateId, grantId, sealed));
    } catch (error) {
      // Not stored (the database didn't answer, say): revoke it, so no live grant is left at
      // Google that nothing holds, then let the caller say it failed.
      await revokeAtGoogle(refresh);
      throw error;
    }
    if (!saved) {
      // Never leave a token live that nothing holds. On the same Google account this also ends the
      // stored grant (one grant per account and client), which the next read reports as broken.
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
