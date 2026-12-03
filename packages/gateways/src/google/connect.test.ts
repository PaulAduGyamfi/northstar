import { randomBytes } from "node:crypto";
import { GOOGLE_READ_SCOPES, type SealedSecret } from "@northstar/db";
import { CandidateId } from "@northstar/domain";
import { trace } from "@opentelemetry/api";
import {
  BasicTracerProvider,
  InMemorySpanExporter,
  SimpleSpanProcessor,
} from "@opentelemetry/sdk-trace-base";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { openGoogleGrant } from "../vault/google-grant.js";
import { masterKeyFrom } from "../vault/key.js";
import { type ConnectPorts, finishGoogleConnect, googleConsentUrl } from "./connect.js";

// Connecting Gmail and Calendar once (NS-320 slice 2), against a fake Google: the global `fetch`
// is stubbed per test. Every token and code here is invented.

const CANDIDATE = CandidateId.parse("00000000-0000-4000-8000-000000000001");
const KEY = masterKeyFrom(randomBytes(32));
const CLIENT = { clientId: "test-client", clientSecret: "test-secret" };
const SCOPES = GOOGLE_READ_SCOPES.join(" ");
const AT = {
  code: "test-code",
  codeVerifier: "test-verifier",
  redirectUri: "http://127.0.0.1:8787/auth/google/callback",
};

const exporter = new InMemorySpanExporter();
beforeAll(() => {
  trace.setGlobalTracerProvider(
    new BasicTracerProvider({ spanProcessors: [new SimpleSpanProcessor(exporter)] }),
  );
});

type Sent = { url: string; body: URLSearchParams };

function google(reply: (url: string) => { status: number; body: unknown } | "drop") {
  const sent: Sent[] = [];
  vi.stubGlobal("fetch", async (input: string, init: RequestInit) => {
    sent.push({ url: String(input), body: new URLSearchParams(String(init.body)) });
    const r = reply(String(input));
    if (r === "drop") throw new TypeError("fetch failed");
    return new Response(JSON.stringify(r.body), { status: r.status });
  });
  return sent;
}

// The token endpoint answers `token`; the revoke endpoint confirms.
const tokenAnswer = (token: { status: number; body: unknown } | "drop") => (url: string) =>
  url.endsWith("/token") ? token : { status: 200, body: {} };

function ports(saved = true) {
  const stored: { grantId: string; sealed: SealedSecret }[] = [];
  const p: ConnectPorts = {
    masterKey: KEY,
    client: CLIENT,
    save: async (_c, grantId, sealed) => {
      stored.push({ grantId, sealed });
      return { saved };
    },
  };
  return { p, stored };
}

const GRANTED = {
  status: 200,
  body: { access_token: "test-access", refresh_token: "test-refresh", scope: SCOPES },
};

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("googleConsentUrl (NS-320)", () => {
  it("asks for exactly the two read scopes, offline, with PKCE and the state", () => {
    const url = new URL(
      googleConsentUrl(CLIENT, {
        redirectUri: AT.redirectUri,
        state: "test-state",
        codeChallenge: "test-challenge",
      }),
    );
    expect([url.origin + url.pathname, Object.fromEntries(url.searchParams)]).toEqual([
      "https://accounts.google.com/o/oauth2/v2/auth",
      {
        client_id: "test-client",
        redirect_uri: AT.redirectUri,
        response_type: "code",
        scope: SCOPES,
        code_challenge: "test-challenge",
        code_challenge_method: "S256",
        state: "test-state",
        access_type: "offline",
        prompt: "consent",
      },
    ]);
  });

  it("never asks Google to add earlier grants' scopes", () => {
    const url = googleConsentUrl(CLIENT, { redirectUri: "x", state: "s", codeChallenge: "c" });
    expect(new URL(url).searchParams.has("include_granted_scopes")).toBe(false);
  });
});

describe("finishGoogleConnect (NS-320)", () => {
  it("swaps the code with its verifier and stores the refresh token sealed for that grant", async () => {
    const sent = google(tokenAnswer(GRANTED));
    const { p, stored } = ports();
    const r = await finishGoogleConnect(p, CANDIDATE, AT);
    const row = stored[0];
    const opened = row
      ? openGoogleGrant(KEY, CANDIDATE, { ...row.sealed, grantId: row.grantId })
      : null;
    expect([
      r,
      sent.map((s) => s.url),
      sent[0]?.body.get("code"),
      sent[0]?.body.get("code_verifier"),
      sent[0]?.body.get("redirect_uri"),
      opened?.ok === true && opened.value.reveal(),
    ]).toEqual([
      { kind: "connected" },
      ["https://oauth2.googleapis.com/token"],
      "test-code",
      "test-verifier",
      AT.redirectUri,
      "test-refresh",
    ]);
  });

  it("stores no copy of the refresh token in the clear", async () => {
    google(tokenAnswer(GRANTED));
    const { p, stored } = ports();
    await finishGoogleConnect(p, CANDIDATE, AT);
    const bytes = Buffer.from(stored[0]?.sealed.ciphertext ?? []).toString("latin1");
    expect(bytes.includes("test-refresh")).toBe(false);
  });

  it("revokes and stores nothing when the grant holds any other scope", async () => {
    const sent = google(
      tokenAnswer({
        status: 200,
        body: {
          access_token: "test-access",
          refresh_token: "test-refresh",
          scope: `${SCOPES} https://www.googleapis.com/auth/gmail.modify`,
        },
      }),
    );
    const { p, stored } = ports();
    const r = await finishGoogleConnect(p, CANDIDATE, AT);
    expect([r, stored.length, sent[1]?.url, sent[1]?.body.get("token")]).toEqual([
      { kind: "wrong_scopes" },
      0,
      "https://oauth2.googleapis.com/revoke",
      "test-refresh",
    ]);
  });

  it("revokes and stores nothing when only one of the two scopes was granted", async () => {
    google(
      tokenAnswer({
        status: 200,
        body: { access_token: "a", refresh_token: "r", scope: GOOGLE_READ_SCOPES[0] },
      }),
    );
    const { p, stored } = ports();
    expect([await finishGoogleConnect(p, CANDIDATE, AT), stored.length]).toEqual([
      { kind: "wrong_scopes" },
      0,
    ]);
  });

  it("revokes the access token and stores nothing when no refresh token came back", async () => {
    const sent = google(
      tokenAnswer({ status: 200, body: { access_token: "test-access", scope: SCOPES } }),
    );
    const { p, stored } = ports();
    const r = await finishGoogleConnect(p, CANDIDATE, AT);
    expect([r, stored.length, sent[1]?.body.get("token")]).toEqual([
      { kind: "no_refresh_token" },
      0,
      "test-access",
    ]);
  });

  it("says Google refused the code, storing nothing", async () => {
    google(tokenAnswer({ status: 400, body: { error: "invalid_grant" } }));
    const { p, stored } = ports();
    expect([await finishGoogleConnect(p, CANDIDATE, AT), stored.length]).toEqual([
      { kind: "refused" },
      0,
    ]);
  });

  it("says Google is unavailable on no answer or a 5xx, storing nothing", async () => {
    const results = [];
    for (const answer of ["drop", { status: 503, body: {} }] as const) {
      google(tokenAnswer(answer));
      results.push(await finishGoogleConnect(ports().p, CANDIDATE, AT));
    }
    expect(results).toEqual([{ kind: "unavailable" }, { kind: "unavailable" }]);
  });

  it("revokes the new grant when another connect stored one first", async () => {
    const sent = google(tokenAnswer(GRANTED));
    const r = await finishGoogleConnect(ports(false).p, CANDIDATE, AT);
    expect([r, sent[1]?.url, sent[1]?.body.get("token")]).toEqual([
      { kind: "already_connected" },
      "https://oauth2.googleapis.com/revoke",
      "test-refresh",
    ]);
  });

  it("seals each grant for its own new id", async () => {
    google(tokenAnswer(GRANTED));
    const { p, stored } = ports();
    await finishGoogleConnect(p, CANDIDATE, AT);
    await finishGoogleConnect(p, CANDIDATE, AT);
    const [a, b] = stored;
    const swapped =
      a && b ? openGoogleGrant(KEY, CANDIDATE, { ...a.sealed, grantId: b.grantId }) : null;
    expect([a?.grantId === b?.grantId, swapped?.ok]).toEqual([false, false]);
  });

  it("revokes the new grant when storing it throws, then fails", async () => {
    const sent = google(tokenAnswer(GRANTED));
    const p: ConnectPorts = {
      ...ports().p,
      save: async () => {
        throw new Error("DatabaseDown");
      },
    };
    const thrown = await finishGoogleConnect(p, CANDIDATE, AT).catch((e: Error) => e.message);
    expect([thrown, sent[1]?.url, sent[1]?.body.get("token")]).toEqual([
      "DatabaseDown",
      "https://oauth2.googleapis.com/revoke",
      "test-refresh",
    ]);
  });

  it("tells a refused sign-in app apart from Google being down", async () => {
    const results = [];
    for (const answer of [
      { status: 401, body: { error: "invalid_client" } },
      { status: 400, body: { error: "redirect_uri_mismatch" } },
    ]) {
      google(tokenAnswer(answer));
      results.push(await finishGoogleConnect(ports().p, CANDIDATE, AT));
    }
    expect(results).toEqual([{ kind: "client_refused" }, { kind: "client_refused" }]);
  });

  it("puts no code, verifier or token on its span", async () => {
    exporter.reset();
    google(tokenAnswer(GRANTED));
    await finishGoogleConnect(ports().p, CANDIDATE, AT);
    const spans = exporter.getFinishedSpans();
    const attrs = JSON.stringify(spans.map((s) => s.attributes));
    expect([
      spans.map((s) => s.name),
      ["test-code", "test-verifier", "test-refresh", "test-access"].some((v) => attrs.includes(v)),
    ]).toEqual([["google.connect"], false]);
  });
});
