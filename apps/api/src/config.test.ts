import { describe, expect, it } from "vitest";
import {
  loadApiConfig,
  loadApiRuntime,
  loadBriefSummary,
  loadExtensionTokenHash,
  loadGoogleReadsClient,
  loadGoogleWritesClient,
  loadOutreachDraft,
  loadProfileCopyDraft,
  loadPublicCareerDna,
  requirePreviewCap,
} from "./config.js";

// A made-up hash (sha256 of "test-key"); never a real key.
const HASH = "62af8704764faf8ea82fc61ce9c4c3908b6cb97d463a634e9e587d7c885db0ef";

describe("loadApiConfig", () => {
  it("reads the key hash and defaults the port and web origin", () => {
    expect(loadApiConfig({ NORTHSTAR_SIGNIN_KEY_SHA256: HASH })).toEqual({
      signinKeySha256: HASH,
      port: 8787,
      webOrigin: "http://northstar.localhost:3100",
    });
  });

  it("refuses the change-me placeholder and names the setting, never the value", () => {
    expect(() => loadApiConfig({ NORTHSTAR_SIGNIN_KEY_SHA256: "change-me" })).toThrow(
      "NORTHSTAR_SIGNIN_KEY_SHA256 must be the SHA-256 of your sign-in key (64 lowercase hex)",
    );
  });

  it("refuses a missing key hash", () => {
    expect(() => loadApiConfig({})).toThrow(/NORTHSTAR_SIGNIN_KEY_SHA256/);
  });

  it("refuses a web origin with a path, since browsers send an origin without one", () => {
    expect(() =>
      loadApiConfig({
        NORTHSTAR_SIGNIN_KEY_SHA256: HASH,
        NORTHSTAR_WEB_ORIGIN: "http://127.0.0.1:3100/app",
      }),
    ).toThrow(
      "NORTHSTAR_WEB_ORIGIN must be an http(s) origin such as http://northstar.localhost:3100",
    );
  });

  it("reads a port and web origin when set", () => {
    expect(
      loadApiConfig({
        NORTHSTAR_SIGNIN_KEY_SHA256: HASH,
        NORTHSTAR_API_PORT: "9100",
        NORTHSTAR_WEB_ORIGIN: "http://localhost:4000",
      }),
    ).toEqual({ signinKeySha256: HASH, port: 9100, webOrigin: "http://localhost:4000" });
  });
});

describe("loadExtensionTokenHash", () => {
  it("is null when the extension token isn't set, so every extension request is refused", () => {
    expect(loadExtensionTokenHash({})).toBeNull();
  });

  it("is null for the change-me placeholder", () => {
    expect(loadExtensionTokenHash({ NORTHSTAR_EXTENSION_TOKEN_SHA256: "change-me" })).toBeNull();
  });

  it("reads a SHA-256 when set", () => {
    expect(loadExtensionTokenHash({ NORTHSTAR_EXTENSION_TOKEN_SHA256: HASH })).toBe(HASH);
  });

  it("refuses anything else that is set, naming the setting", () => {
    expect(() => loadExtensionTokenHash({ NORTHSTAR_EXTENSION_TOKEN_SHA256: "abc" })).toThrow(
      "NORTHSTAR_EXTENSION_TOKEN_SHA256 must be the SHA-256 of the extension token (64 lowercase hex), or change-me to leave the extension off",
    );
  });
});

describe("loadGoogleReadsClient (NS-320)", () => {
  const ID = "123-test.apps.googleusercontent.com";

  it("is off while both are unset or placeholders", () => {
    expect([
      loadGoogleReadsClient({}),
      loadGoogleReadsClient({
        GOOGLE_READS_OAUTH_CLIENT_ID: "change-me",
        GOOGLE_READS_OAUTH_CLIENT_SECRET: "change-me",
      }),
    ]).toEqual([null, null]);
  });

  it("reads the client when both are set", () => {
    expect(
      loadGoogleReadsClient({
        GOOGLE_READS_OAUTH_CLIENT_ID: ID,
        GOOGLE_READS_OAUTH_CLIENT_SECRET: "test-secret",
      }),
    ).toEqual({ clientId: ID, clientSecret: "test-secret" });
  });

  it("refuses one without the other, naming the settings and never a value", () => {
    expect(() => loadGoogleReadsClient({ GOOGLE_READS_OAUTH_CLIENT_ID: ID })).toThrow(
      "GOOGLE_READS_OAUTH_CLIENT_ID and GOOGLE_READS_OAUTH_CLIENT_SECRET must both be set, or both left as change-me",
    );
  });

  it("refuses an id that isn't a Google client id, without quoting it", () => {
    let message = "";
    try {
      loadGoogleReadsClient({
        GOOGLE_READS_OAUTH_CLIENT_ID: "test-not-a-client",
        GOOGLE_READS_OAUTH_CLIENT_SECRET: "test-secret",
      });
    } catch (e) {
      message = (e as Error).message;
    }
    expect([
      message.startsWith("GOOGLE_READS_OAUTH_CLIENT_ID must be"),
      message.includes("test-"),
    ]).toEqual([true, false]);
  });
});

describe("loadGoogleWritesClient (NS-415)", () => {
  const ID = "456-test.apps.googleusercontent.com";
  const write = {
    GOOGLE_WRITES_OAUTH_CLIENT_ID: ID,
    GOOGLE_WRITES_OAUTH_CLIENT_SECRET: "test-secret",
  };

  it("is off while both are unset or placeholders", () => {
    expect([
      loadGoogleWritesClient({}),
      loadGoogleWritesClient({
        GOOGLE_WRITES_OAUTH_CLIENT_ID: "change-me",
        GOOGLE_WRITES_OAUTH_CLIENT_SECRET: "change-me",
      }),
    ]).toEqual([null, null]);
  });

  it("reads the client when both are set and it is its own", () => {
    expect(
      loadGoogleWritesClient({
        ...write,
        GOOGLE_READS_OAUTH_CLIENT_ID: "123-test.apps.googleusercontent.com",
      }),
    ).toEqual({ clientId: ID, clientSecret: "test-secret" });
  });

  it("refuses the reads client's id, naming the settings only", () => {
    expect(() => loadGoogleWritesClient({ ...write, GOOGLE_READS_OAUTH_CLIENT_ID: ID })).toThrow(
      /^GOOGLE_WRITES_OAUTH_CLIENT_ID must be its own client, not GOOGLE_READS_OAUTH_CLIENT_ID or GOOGLE_OAUTH_CLIENT_ID$/,
    );
  });

  it("refuses the per-run consents' client id", () => {
    expect(() => loadGoogleWritesClient({ ...write, GOOGLE_OAUTH_CLIENT_ID: ` ${ID} ` })).toThrow(
      /must be its own client/,
    );
  });

  it("refuses one without the other, naming its own settings", () => {
    expect(() => loadGoogleWritesClient({ GOOGLE_WRITES_OAUTH_CLIENT_ID: ID })).toThrow(
      "GOOGLE_WRITES_OAUTH_CLIENT_ID and GOOGLE_WRITES_OAUTH_CLIENT_SECRET must both be set, or both left as change-me",
    );
  });
});

describe("loadBriefSummary (NS-283 slice 6)", () => {
  it("is off unless the setting says on", () => {
    expect([
      loadBriefSummary({}),
      loadBriefSummary({ INTERVIEW_BRIEF_SUMMARY: "" }),
      loadBriefSummary({ INTERVIEW_BRIEF_SUMMARY: "off" }),
      loadBriefSummary({ INTERVIEW_BRIEF_SUMMARY: "on" }),
    ]).toEqual([false, false, false, true]);
  });

  it("refuses any other value by name, never echoing it", () => {
    expect(() => loadBriefSummary({ INTERVIEW_BRIEF_SUMMARY: "yes-secret" })).toThrow(
      /^INTERVIEW_BRIEF_SUMMARY must be on or off$/,
    );
  });
});

describe("loadOutreachDraft (NS-538 slice 4b-3)", () => {
  it("is off unless the setting says on", () => {
    expect([
      loadOutreachDraft({}),
      loadOutreachDraft({ OUTREACH_DRAFT: "" }),
      loadOutreachDraft({ OUTREACH_DRAFT: "off" }),
      loadOutreachDraft({ OUTREACH_DRAFT: "on" }),
    ]).toEqual([false, false, false, true]);
  });

  it("refuses any other value by name, never echoing it", () => {
    expect(() => loadOutreachDraft({ OUTREACH_DRAFT: "yes-secret" })).toThrow(
      /^OUTREACH_DRAFT must be on or off$/,
    );
  });
});

describe("loadPublicCareerDna (NS-540)", () => {
  it("is off unless the setting says on", () => {
    expect([
      loadPublicCareerDna({}),
      loadPublicCareerDna({ PUBLIC_CAREER_DNA: "" }),
      loadPublicCareerDna({ PUBLIC_CAREER_DNA: "off" }),
      loadPublicCareerDna({ PUBLIC_CAREER_DNA: "on" }),
    ]).toEqual([false, false, false, true]);
  });

  it("refuses any other value by name, never echoing it", () => {
    expect(() => loadPublicCareerDna({ PUBLIC_CAREER_DNA: "yes-secret" })).toThrow(
      /^PUBLIC_CAREER_DNA must be on or off$/,
    );
  });
});

describe("requirePreviewCap (NS-540)", () => {
  it("lets the API start with the preview off, or on with its own cap", () => {
    expect([
      requirePreviewCap(false, null, false),
      requirePreviewCap(false, 5, false),
      requirePreviewCap(true, 5, true),
    ]).toEqual([undefined, undefined, undefined]);
  });

  it("stops the API with the preview on and no cap for its route", () => {
    expect(() => requirePreviewCap(true, null, true)).toThrow(
      /^PUBLIC_CAREER_DNA=on needs a career-dna-preview cap in LLM_ROUTE_DAILY_CAPS_USD$/,
    );
  });

  it("stops the API with the preview on and no real Anthropic key", () => {
    expect(() => requirePreviewCap(true, 5, false)).toThrow(
      /^PUBLIC_CAREER_DNA=on needs a real ANTHROPIC_API_KEY$/,
    );
  });
});

describe("loadProfileCopyDraft (NS-558 slice 2)", () => {
  it("is off unless the setting says on", () => {
    expect([
      loadProfileCopyDraft({}),
      loadProfileCopyDraft({ PROFILE_COPY_DRAFT: "" }),
      loadProfileCopyDraft({ PROFILE_COPY_DRAFT: "off" }),
      loadProfileCopyDraft({ PROFILE_COPY_DRAFT: "on" }),
    ]).toEqual([false, false, false, true]);
  });

  it("refuses any other value by name, never echoing it", () => {
    expect(() => loadProfileCopyDraft({ PROFILE_COPY_DRAFT: "yes-secret" })).toThrow(
      /^PROFILE_COPY_DRAFT must be on or off$/,
    );
  });
});

describe("loadApiRuntime (NS-430)", () => {
  it("picks each setting by name and passes its value on as it is", () => {
    expect(
      loadApiRuntime({
        ANTHROPIC_API_KEY: "test-key",
        VAULT_MASTER_KEY_FILE: "/home/example/vault.key",
        ALERT_TIME_ZONE: " Europe/Paris ",
        LLM_DAILY_CAP_USD: "5",
        LLM_MONTHLY_CAP_USD: "50",
        LLM_ROUTE_DAILY_CAPS_USD: "answer-draft=1",
        UNRELATED: "left out",
      }),
    ).toEqual({
      anthropicKey: "test-key",
      vaultKeyFile: "/home/example/vault.key",
      vaultKeyNamed: true,
      alertTimeZone: "Europe/Paris",
      llmCaps: {
        LLM_DAILY_CAP_USD: "5",
        LLM_MONTHLY_CAP_USD: "50",
        LLM_ROUTE_DAILY_CAPS_USD: "answer-draft=1",
      },
    });
  });

  it("says the vault key isn't named while it is unset or still the placeholder", () => {
    expect([
      loadApiRuntime({}).vaultKeyNamed,
      loadApiRuntime({ VAULT_MASTER_KEY_FILE: "change-me" }).vaultKeyNamed,
      loadApiRuntime({}).alertTimeZone,
    ]).toEqual([false, false, ""]);
  });
});
