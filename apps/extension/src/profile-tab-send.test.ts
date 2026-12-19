import { describe, expect, it } from "vitest";
import { PROFILE_TAB_TIMEOUT_MS, profileTabRequest, profileTabResult } from "./profile-tab-send.js";

const SETTINGS = { apiOrigin: "http://127.0.0.1:8787", token: "test-key" };

describe("profileTabRequest", () => {
  it("posts exactly the three facts to Northstar with the extension key and a time limit", () => {
    const { url, init } = profileTabRequest(SETTINGS, {
      headline: true,
      about: false,
      featured: true,
    });
    expect([url, init.method, init.headers, init.body]).toEqual([
      "http://127.0.0.1:8787/extension/profile-tab",
      "POST",
      { "content-type": "application/json", authorization: "Bearer test-key" },
      JSON.stringify({ headline: true, about: false, featured: true }),
    ]);
    expect(init.signal).toBeInstanceOf(AbortSignal);
    expect(PROFILE_TAB_TIMEOUT_MS).toBe(60_000);
  });

  it("sends nothing but the three booleans, whatever else the facts carry", () => {
    const facts = { headline: true, about: true, featured: false, words: "About text" };
    expect(profileTabRequest(SETTINGS, facts).init.body).toBe(
      JSON.stringify({ headline: true, about: true, featured: false }),
    );
  });
});

describe("profileTabResult", () => {
  it("words each answer from its status and count only", () => {
    const finding = { code: "linkedin_no_about", subject: null, profile: null };
    expect([
      profileTabResult(200, { outcome: "ok", findings: [] }),
      profileTabResult(200, { outcome: "ok", findings: [finding] }),
      profileTabResult(200, { outcome: "ok", findings: [finding, finding] }),
      profileTabResult(401, null),
      profileTabResult(503, { error: "unavailable" }),
      profileTabResult(0, null),
      profileTabResult(400, { error: "secret detail" }),
      profileTabResult(200, { outcome: "ok" }),
    ]).toEqual([
      "Checked. Nothing to fix on this profile.",
      "Checked. Northstar found 1 thing to improve. See it under Profile grade in Northstar.",
      "Checked. Northstar found 2 things to improve. See them under Profile grade in Northstar.",
      "Your extension key was not accepted. Check the extension's options.",
      "Northstar couldn't save the check. Try again in a minute.",
      "Northstar didn't answer. Check that it's running, then try again.",
      "Northstar couldn't check this profile. Try again.",
      "Northstar couldn't check this profile. Try again.",
    ]);
  });
});
