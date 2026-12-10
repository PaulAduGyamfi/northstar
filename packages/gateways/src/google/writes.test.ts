import { randomBytes } from "node:crypto";
import { inspect } from "node:util";
import {
  GOOGLE_READ_SCOPES,
  GOOGLE_WRITE_SCOPES,
  type SealedGoogleWriteGrant,
  type SealedSecret,
} from "@northstar/db";
import { CandidateId } from "@northstar/domain";
import { afterEach, describe, expect, it, vi } from "vitest";
import { storedCalendarAccess } from "../calendar/stored.js";
import { storedComposeAccess } from "../mail/stored.js";
import { openGoogleGrant, sealGoogleGrant } from "../vault/google-grant.js";
import { openGoogleWriteGrant, sealGoogleWriteGrant } from "../vault/google-write-grant.js";
import { masterKeyFrom } from "../vault/key.js";
import { openSecret } from "../vault/open.js";
import { sealSecret } from "../vault/seal.js";
import { VaultSecret } from "../vault/secret.js";
import {
  finishGoogleWriteConnect,
  GOOGLE_WRITES_SUBSYSTEM,
  type GoogleWritePorts,
  googleWriteAccess,
  googleWriteConsentUrl,
  isWriteOnlyGrant,
  revokeGoogleWriteGrant,
} from "./writes.js";

// The stored Google write grant (NS-415, ADR-0052), against a fake Google: the global `fetch` is
// stubbed per test. Every token here is invented.

const CANDIDATE = CandidateId.parse("00000000-0000-4000-8000-000000000001");
const KEY = masterKeyFrom(randomBytes(32));
const REFRESH = "test-write-refresh-token";
const SCOPES = GOOGLE_WRITE_SCOPES.join(" ");
const CLIENT = { clientId: "test-writes-client", clientSecret: "test-secret" };
const GRANT_ID = "00000000-0000-4000-8000-0000000000bb";
const TOKEN_URL = "https://oauth2.googleapis.com/token";
const REVOKE_URL = "https://oauth2.googleapis.com/revoke";

const grant = (refresh = REFRESH): SealedGoogleWriteGrant => ({
  grantId: GRANT_ID,
  ...sealGoogleWriteGrant(KEY, CANDIDATE, GRANT_ID, new VaultSecret(refresh)),
});

type Sent = { url: string; body: string };

function google(reply: (url: string) => { status: number; body: unknown } | "drop") {
  const sent: Sent[] = [];
  vi.stubGlobal("fetch", async (input: string, init: RequestInit) => {
    sent.push({ url: String(input), body: String(init.body) });
    const r = reply(String(input));
    if (r === "drop") throw new TypeError("fetch failed");
    return new Response(JSON.stringify(r.body), { status: r.status });
  });
  return sent;
}

function ports(over: Partial<GoogleWritePorts> = {}) {
  const broken: string[] = [];
  const asked: string[] = [];
  const p: GoogleWritePorts = {
    masterKey: KEY,
    client: CLIENT,
    isOn: async (subsystem) => {
      asked.push(subsystem);
      return true;
    },
    breaker: { acquire: async () => ({ allowed: true, probe: false }), report: async () => {} },
    readSealed: async () => grant(),
    markBroken: async (_c, grantId) => {
      broken.push(grantId);
    },
    ...over,
  };
  return { p, broken, asked };
}

const ok = (scope = SCOPES) => ({
  status: 200,
  body: { access_token: "test-write-access", scope, expires_in: 3599 },
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("isWriteOnlyGrant (NS-415)", () => {
  it("takes exactly the two write scopes in any order and nothing else", () => {
    expect([
      isWriteOnlyGrant(SCOPES),
      isWriteOnlyGrant([...GOOGLE_WRITE_SCOPES].reverse().join(" ")),
      isWriteOnlyGrant(GOOGLE_WRITE_SCOPES[0]),
      isWriteOnlyGrant(`${SCOPES} ${GOOGLE_READ_SCOPES[0]}`),
      isWriteOnlyGrant(GOOGLE_READ_SCOPES.join(" ")),
      isWriteOnlyGrant(undefined),
    ]).toEqual([true, true, false, false, false, false]);
  });
});

describe("googleWriteAccess (NS-415)", () => {
  it("swaps the stored write grant for an access token, sending the refresh token only to Google", async () => {
    const sent = google(() => ok());
    const { p, asked } = ports();
    const r = await googleWriteAccess(p, CANDIDATE);
    const body = new URLSearchParams(sent[0]?.body);
    expect([
      r.kind === "ok" && r.token.value(),
      r.kind === "ok" && r.token.scopes,
      sent.map((s) => s.url),
      body.get("refresh_token"),
      body.get("client_id"),
      asked,
    ]).toEqual([
      "test-write-access",
      [...GOOGLE_WRITE_SCOPES],
      [TOKEN_URL],
      REFRESH,
      CLIENT.clientId,
      [GOOGLE_WRITES_SUBSYSTEM],
    ]);
  });

  it("asks Google nothing while the google_writes switch is off", async () => {
    const sent = google(() => ok());
    const r = await googleWriteAccess(ports({ isOn: async () => false }).p, CANDIDATE);
    expect([r.kind, sent.length]).toEqual(["paused", 0]);
  });

  it("asks nothing with no grant stored, or while the google breaker is open", async () => {
    const sent = google(() => ok());
    const none = await googleWriteAccess(ports({ readSealed: async () => null }).p, CANDIDATE);
    const held = await googleWriteAccess(
      ports({ breaker: { acquire: async () => ({ allowed: false }), report: async () => {} } }).p,
      CANDIDATE,
    );
    expect([none.kind, held.kind, sent.length]).toEqual(["not_connected", "held_back", 0]);
  });

  it("never opens a read grant's sealed bytes as the write grant", async () => {
    const sent = google(() => ok());
    const readSealed: SealedSecret = sealGoogleGrant(
      KEY,
      CANDIDATE,
      GRANT_ID,
      new VaultSecret(REFRESH),
    );
    const r = await googleWriteAccess(
      ports({ readSealed: async () => ({ grantId: GRANT_ID, ...readSealed }) }).p,
      CANDIDATE,
    );
    expect([r.kind, sent.length]).toEqual(["unreadable", 0]);
  });

  it("never opens the write grant as the read grant or a tenant password, or the other way round", () => {
    const write = grant();
    const asRead = openGoogleGrant(KEY, CANDIDATE, write);
    const asVault = openSecret(KEY, CANDIDATE, {
      ...write,
      secretId: GRANT_ID,
      tenantKey: GRANT_ID,
      version: 1,
    });
    const password = sealSecret(KEY, CANDIDATE, GRANT_ID, new VaultSecret(REFRESH));
    const passwordAsWrite = openGoogleWriteGrant(KEY, CANDIDATE, {
      grantId: GRANT_ID,
      ...password,
    });
    expect([asRead.ok, asVault.ok, passwordAsWrite.ok]).toEqual([false, false, false]);
  });

  it("marks the grant broken when Google refuses it", async () => {
    google(() => ({ status: 400, body: { error: "invalid_grant" } }));
    const { p, broken } = ports();
    expect([(await googleWriteAccess(p, CANDIDATE)).kind, broken]).toEqual(["broken", [GRANT_ID]]);
  });

  it("revokes and marks broken a grant whose answer names any other scope", async () => {
    const sent = google((url) =>
      url === TOKEN_URL ? ok(`${SCOPES} ${GOOGLE_READ_SCOPES[0]}`) : { status: 200, body: {} },
    );
    const { p, broken } = ports();
    const r = await googleWriteAccess(p, CANDIDATE);
    expect([r.kind, broken, sent.map((s) => s.url)]).toEqual([
      "broken",
      [GRANT_ID],
      [TOKEN_URL, REVOKE_URL],
    ]);
  });

  it("never uses an answer that lists no scopes", async () => {
    google(() => ({ status: 200, body: { access_token: "test-write-access" } }));
    const { p, broken } = ports();
    expect([(await googleWriteAccess(p, CANDIDATE)).kind, broken]).toEqual(["unavailable", []]);
  });

  it("prints a mask, never the token", async () => {
    google(() => ok());
    const r = await googleWriteAccess(ports().p, CANDIDATE);
    if (r.kind !== "ok") throw new Error(r.kind);
    expect([String(r.token), JSON.stringify(r.token), inspect(r.token)]).toEqual([
      "[redacted]",
      '"[redacted]"',
      "[redacted]",
    ]);
  });
});

describe("the writers' tokens from the stored grant (NS-415)", () => {
  it("gives the draft writer its own token with the compose scope", async () => {
    google(() => ok());
    const r = await storedComposeAccess(ports().p, CANDIDATE);
    if (r.kind !== "ok") throw new Error(r.kind);
    expect([r.access.hasComposeScope(), String(r.access)]).toEqual([true, "[GmailComposeAccess]"]);
  });

  it("gives the calendar writer its own token with the app-created scope", async () => {
    google(() => ok());
    const r = await storedCalendarAccess(ports().p, CANDIDATE);
    if (r.kind !== "ok") throw new Error(r.kind);
    expect([r.access.hasWriteScope(), String(r.access)]).toEqual([true, "[CalendarWriteAccess]"]);
  });

  it("passes on why there is no token", async () => {
    const r = await storedComposeAccess(ports({ isOn: async () => false }).p, CANDIDATE);
    expect(r).toEqual({ kind: "paused" });
  });
});

describe("googleWriteConsentUrl (NS-415)", () => {
  it("asks for exactly the two write scopes, offline, with a fresh consent and no earlier scopes", () => {
    const url = new URL(
      googleWriteConsentUrl(CLIENT, {
        redirectUri: "http://127.0.0.1:8787/auth/google/callback",
        state: "test-state",
        codeChallenge: "test-challenge",
      }),
    );
    const q = url.searchParams;
    expect([
      q.get("scope"),
      q.get("client_id"),
      q.get("access_type"),
      q.get("prompt"),
      q.get("code_challenge_method"),
      q.has("include_granted_scopes"),
    ]).toEqual([SCOPES, CLIENT.clientId, "offline", "consent", "S256", false]);
  });
});

describe("finishGoogleWriteConnect (NS-415)", () => {
  const at = {
    code: "test-code",
    codeVerifier: "test-verifier",
    redirectUri: "http://127.0.0.1/cb",
  };

  it("stores the grant sealed for the write domain, under the id it was sealed for", async () => {
    google(() => ({
      status: 200,
      body: { access_token: "a", refresh_token: REFRESH, scope: SCOPES },
    }));
    const saved: { grantId: string; sealed: SealedSecret }[] = [];
    const r = await finishGoogleWriteConnect(
      {
        masterKey: KEY,
        client: CLIENT,
        save: async (_c, grantId, sealed) => {
          saved.push({ grantId, sealed });
          return { saved: true };
        },
      },
      CANDIDATE,
      at,
    );
    const s = saved[0];
    if (!s) throw new Error("nothing saved");
    const opened = openGoogleWriteGrant(KEY, CANDIDATE, { grantId: s.grantId, ...s.sealed });
    expect([r.kind, opened.ok && opened.value.reveal()]).toEqual(["connected", REFRESH]);
  });

  it("revokes and stores nothing for a grant of the read scopes", async () => {
    const sent = google((url) =>
      url === TOKEN_URL
        ? {
            status: 200,
            body: {
              access_token: "a",
              refresh_token: REFRESH,
              scope: GOOGLE_READ_SCOPES.join(" "),
            },
          }
        : { status: 200, body: {} },
    );
    let saves = 0;
    const r = await finishGoogleWriteConnect(
      {
        masterKey: KEY,
        client: CLIENT,
        save: async () => {
          saves += 1;
          return { saved: true };
        },
      },
      CANDIDATE,
      at,
    );
    expect([r.kind, saves, sent.map((s) => s.url)]).toEqual([
      "wrong_scopes",
      0,
      [TOKEN_URL, REVOKE_URL],
    ]);
  });

  it("revokes a grant another connect beat, so none stays live that nothing holds", async () => {
    const sent = google((url) =>
      url === TOKEN_URL
        ? { status: 200, body: { access_token: "a", refresh_token: REFRESH, scope: SCOPES } }
        : { status: 200, body: {} },
    );
    const r = await finishGoogleWriteConnect(
      { masterKey: KEY, client: CLIENT, save: async () => ({ saved: false }) },
      CANDIDATE,
      at,
    );
    expect([r.kind, sent.map((s) => s.url)]).toEqual([
      "already_connected",
      [TOKEN_URL, REVOKE_URL],
    ]);
  });
});

describe("revokeGoogleWriteGrant (NS-415)", () => {
  it("asks Google to revoke first, then deletes that grant", async () => {
    const order: string[] = [];
    google((url) => {
      order.push(url);
      return { status: 200, body: {} };
    });
    const r = await revokeGoogleWriteGrant(
      {
        masterKey: KEY,
        readSealedForRevoke: async () => grant(),
        deleteGrant: async (_c, grantId, revoked) => {
          order.push(`delete ${grantId} ${revoked}`);
          return { deleted: true };
        },
      },
      CANDIDATE,
    );
    expect([r, order]).toEqual([
      { deleted: true, revoked: true },
      [REVOKE_URL, `delete ${GRANT_ID} true`],
    ]);
  });

  it("still deletes the sealed copy when Google doesn't answer, and says so", async () => {
    google(() => "drop");
    const r = await revokeGoogleWriteGrant(
      {
        masterKey: KEY,
        readSealedForRevoke: async () => grant(),
        deleteGrant: async () => ({ deleted: true }),
      },
      CANDIDATE,
    );
    expect(r).toEqual({ deleted: true, revoked: false });
  });
});
