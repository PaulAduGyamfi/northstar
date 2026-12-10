import { randomBytes } from "node:crypto";
import { inspect } from "node:util";
import { GOOGLE_READ_SCOPES, type SealedGoogleGrant } from "@northstar/db";
import { CandidateId } from "@northstar/domain";
import { afterEach, describe, expect, it, vi } from "vitest";
import { sealGoogleGrant } from "../vault/google-grant.js";
import { masterKeyFrom } from "../vault/key.js";
import { sealSecret } from "../vault/seal.js";
import { VaultSecret } from "../vault/secret.js";
import {
  type GoogleReadPorts,
  GoogleReadToken,
  googleReadAccess,
  isReadOnlyGrant,
  revokeGoogleGrant,
} from "./reads.js";

// The stored read-only Google grant in use (NS-320, ADR-0040), against a fake Google: the global
// `fetch` is stubbed per test. Every token here is invented.

const CANDIDATE = CandidateId.parse("00000000-0000-4000-8000-000000000001");
const KEY = masterKeyFrom(randomBytes(32));
const REFRESH = "test-refresh-token";
const SCOPES = GOOGLE_READ_SCOPES.join(" ");

const GRANT_ID = "00000000-0000-4000-8000-0000000000aa";
const grant = (refresh = REFRESH, key = KEY): SealedGoogleGrant => ({
  grantId: GRANT_ID,
  ...sealGoogleGrant(key, CANDIDATE, GRANT_ID, new VaultSecret(refresh)),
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

function ports(over: Partial<GoogleReadPorts> = {}) {
  const broken: string[] = [];
  const p: GoogleReadPorts = {
    masterKey: KEY,
    client: { clientId: "test-client", clientSecret: "test-secret" },
    isOn: async () => true,
    breaker: { acquire: async () => ({ allowed: true, probe: false }), report: async () => {} },
    readSealed: async () => grant(),
    markBroken: async (_c, grantId) => {
      broken.push(grantId);
    },
    ...over,
  };
  return { p, broken };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("googleReadAccess (NS-320)", () => {
  it("swaps the stored grant for an access token, sending the refresh token only to Google", async () => {
    const sent = google(() => ({
      status: 200,
      body: { access_token: "test-access", scope: SCOPES, expires_in: 3599 },
    }));
    const r = await googleReadAccess(ports().p, CANDIDATE);
    const body = new URLSearchParams(sent[0]?.body);
    expect([
      r.kind === "ok" && r.token.value(),
      sent.map((s) => s.url),
      body.get("grant_type"),
      body.get("refresh_token"),
    ]).toEqual(["test-access", ["https://oauth2.googleapis.com/token"], "refresh_token", REFRESH]);
  });

  it("never prints the access token", () => {
    const t = new GoogleReadToken("test-access");
    expect([String(t), JSON.stringify({ t }), inspect(t)]).toEqual([
      "[redacted]",
      '{"t":"[redacted]"}',
      "[redacted]",
    ]);
  });

  it("asks nothing while reads are paused", async () => {
    const sent = google(() => ({ status: 200, body: {} }));
    const r = await googleReadAccess(ports({ isOn: async () => false }).p, CANDIDATE);
    expect([r, sent]).toEqual([{ kind: "paused" }, []]);
  });

  it("asks nothing without a grant", async () => {
    const sent = google(() => ({ status: 200, body: {} }));
    const r = await googleReadAccess(ports({ readSealed: async () => null }).p, CANDIDATE);
    expect([r, sent]).toEqual([{ kind: "not_connected" }, []]);
  });

  it("marks the grant broken when Google refuses it", async () => {
    google(() => ({ status: 400, body: { error: "invalid_grant" } }));
    const { p, broken } = ports();
    expect([await googleReadAccess(p, CANDIDATE), broken]).toEqual([
      { kind: "broken" },
      ["00000000-0000-4000-8000-0000000000aa"],
    ]);
  });

  it("never uses a grant that holds any other scope, and marks it broken", async () => {
    google(() => ({
      status: 200,
      body: { access_token: "test-access", scope: `${SCOPES} https://mail.google.com/` },
    }));
    const { p, broken } = ports();
    expect([await googleReadAccess(p, CANDIDATE), broken.length]).toEqual([{ kind: "broken" }, 1]);
  });

  it("asks Google to revoke a grant that holds any other scope, at once", async () => {
    const sent = google((url) =>
      url.endsWith("/token")
        ? {
            status: 200,
            body: { access_token: "test-access", scope: `${SCOPES} https://mail.google.com/` },
          }
        : { status: 200, body: {} },
    );
    await googleReadAccess(ports().p, CANDIDATE);
    expect(sent.map((x) => x.url)).toEqual([
      "https://oauth2.googleapis.com/token",
      "https://oauth2.googleapis.com/revoke",
    ]);
  });

  it("says Google is unavailable on no answer or a 5xx, and breaks nothing", async () => {
    for (const reply of ["drop", { status: 503, body: {} }] as const) {
      google(() => reply);
      const { p, broken } = ports();
      expect([await googleReadAccess(p, CANDIDATE), broken]).toEqual([{ kind: "unavailable" }, []]);
    }
  });

  it("says Google refused the reads client itself, and breaks nothing", async () => {
    const replies = [
      { status: 401, body: { error: "invalid_client" } },
      { status: 400, body: { error: "unauthorized_client" } },
    ] as const;
    for (const reply of replies) {
      google(() => reply);
      const { p, broken } = ports();
      expect([await googleReadAccess(p, CANDIDATE), broken]).toEqual([
        { kind: "client_refused" },
        [],
      ]);
    }
  });

  it("still reads another 400 as Google being unavailable", async () => {
    google(() => ({ status: 400, body: { error: "invalid_request" } }));
    const { p, broken } = ports();
    expect([await googleReadAccess(p, CANDIDATE), broken]).toEqual([{ kind: "unavailable" }, []]);
  });

  it("refuses a sealed copy made under another key, asking nothing", async () => {
    const sent = google(() => ({ status: 200, body: {} }));
    const other = grant(REFRESH, masterKeyFrom(randomBytes(32)));
    const r = await googleReadAccess(ports({ readSealed: async () => other }).p, CANDIDATE);
    expect([r, sent]).toEqual([{ kind: "unreadable" }, []]);
  });

  it("won't open a vault secret sealed under the grant's own id as a grant", async () => {
    google(() => ({ status: 200, body: {} }));
    // Same candidate, same key name: only the domain differs, and that is enough.
    const tenant: SealedGoogleGrant = {
      grantId: GRANT_ID,
      ...sealSecret(KEY, CANDIDATE, GRANT_ID, new VaultSecret("test-password")),
    };
    const r = await googleReadAccess(ports({ readSealed: async () => tenant }).p, CANDIDATE);
    expect(r).toEqual({ kind: "unreadable" });
  });

  it("won't open an older grant swapped into another grant's row", async () => {
    google(() => ({ status: 200, body: {} }));
    const swapped = { ...grant(), grantId: "00000000-0000-4000-8000-0000000000bb" };
    const r = await googleReadAccess(ports({ readSealed: async () => swapped }).p, CANDIDATE);
    expect(r).toEqual({ kind: "unreadable" });
  });

  it("never uses an answer that doesn't list its scopes, and breaks nothing", async () => {
    google(() => ({ status: 200, body: { access_token: "test-access" } }));
    const { p, broken } = ports();
    expect([await googleReadAccess(p, CANDIDATE), broken]).toEqual([{ kind: "unavailable" }, []]);
  });
});

describe("googleReadAccess's breaker (NS-320 slice 3)", () => {
  it("asks Google nothing while the google breaker is open", async () => {
    const sent = google(() => ({ status: 200, body: {} }));
    const r = await googleReadAccess(
      ports({ breaker: { acquire: async () => ({ allowed: false }), report: async () => {} } }).p,
      CANDIDATE,
    );
    expect([r, sent]).toEqual([{ kind: "held_back" }, []]);
  });

  it("reports no answer, 429 and 5xx against it, and a refused grant as Google answering", async () => {
    const reported: unknown[] = [];
    const breaker = {
      acquire: async () => ({ allowed: true as const, probe: false as const }),
      report: async (_d: string, outcome: unknown) => {
        reported.push(outcome);
      },
    };
    for (const answer of [
      "drop",
      { status: 429, body: {} },
      { status: 503, body: {} },
      { status: 400, body: { error: "invalid_grant" } },
    ] as const) {
      google(() => answer);
      await googleReadAccess(ports({ breaker }).p, CANDIDATE);
    }
    expect(reported).toEqual([
      { ok: false, error: "NoAnswer" },
      { ok: false, error: "Http429" },
      { ok: false, error: "Http503" },
      { ok: true },
    ]);
  });
});

describe("googleReadAccess when the breaker can't be written (NS-320 slice 3)", () => {
  it("keeps the token Google issued when the breaker report throws", async () => {
    google(() => ({
      status: 200,
      body: { access_token: "test-access", scope: SCOPES, expires_in: 3599 },
    }));
    const breaker = {
      acquire: async () => ({ allowed: true as const, probe: false as const }),
      report: async () => {
        throw new Error("database down");
      },
    };
    const r = await googleReadAccess(ports({ breaker }).p, CANDIDATE);
    expect(r.kind === "ok" && r.token.value()).toBe("test-access");
  });
});

describe("isReadOnlyGrant (NS-320)", () => {
  it("takes exactly the two read scopes, in any order", () => {
    expect([
      isReadOnlyGrant(SCOPES),
      isReadOnlyGrant([...GOOGLE_READ_SCOPES].reverse().join(" ")),
      isReadOnlyGrant(GOOGLE_READ_SCOPES[0]),
      isReadOnlyGrant(`${SCOPES} https://www.googleapis.com/auth/gmail.compose`),
      isReadOnlyGrant(undefined),
    ]).toEqual([true, true, false, false, false]);
  });
});

describe("revokeGoogleGrant (NS-320)", () => {
  const revokePorts = (deleted: { grantId: string; revoked: boolean }[], sealed = grant()) => ({
    masterKey: KEY,
    readSealedForRevoke: async () => sealed,
    deleteGrant: async (_c: CandidateId, grantId: string, revoked: boolean) => {
      deleted.push({ grantId, revoked });
      return { deleted: true };
    },
  });

  it("asks Google to revoke the grant, then deletes that grant", async () => {
    const sent = google(() => ({ status: 200, body: {} }));
    const deleted: { grantId: string; revoked: boolean }[] = [];
    const r = await revokeGoogleGrant(revokePorts(deleted), CANDIDATE);
    expect([
      r,
      deleted,
      sent.map((x) => x.url),
      new URLSearchParams(sent[0]?.body).get("token"),
    ]).toEqual([
      { deleted: true, revoked: true },
      [{ grantId: GRANT_ID, revoked: true }],
      ["https://oauth2.googleapis.com/revoke"],
      REFRESH,
    ]);
  });

  it("still deletes the sealed copy when Google doesn't answer", async () => {
    google(() => "drop");
    const deleted: { grantId: string; revoked: boolean }[] = [];
    expect([await revokeGoogleGrant(revokePorts(deleted), CANDIDATE), deleted]).toEqual([
      { deleted: true, revoked: false },
      [{ grantId: GRANT_ID, revoked: false }],
    ]);
  });

  it("counts a token Google already forgot as revoked", async () => {
    google(() => ({ status: 400, body: { error: "invalid_token" } }));
    const deleted: { grantId: string; revoked: boolean }[] = [];
    expect((await revokeGoogleGrant(revokePorts(deleted), CANDIDATE)).revoked).toBe(true);
  });

  it("does nothing without a grant", async () => {
    const sent = google(() => ({ status: 200, body: {} }));
    const deleted: { grantId: string; revoked: boolean }[] = [];
    const r = await revokeGoogleGrant(
      { ...revokePorts(deleted), readSealedForRevoke: async () => null },
      CANDIDATE,
    );
    expect([r, deleted, sent]).toEqual([{ deleted: false, revoked: false }, [], []]);
  });
});
