import { describe, expect, it } from "vitest";
import { keysText, newKeys } from "./keys.js";
import { keyMatches } from "./sessions.js";

// `pnpm keys` (NS-295) on a fixed random source: no real randomness, nothing stored.

// Each call gives the next fixed buffer, so the key and the token differ.
function fixedRandom() {
  let n = 0;
  return (bytes: number) => Buffer.alloc(bytes, ++n);
}

describe("newKeys (NS-295)", () => {
  it("makes a key and a token whose SHA-256 lines the API accepts", () => {
    const keys = newKeys(fixedRandom());
    expect([
      keyMatches(keys.signinKey, keys.signinKeySha256),
      keyMatches(keys.extensionToken, keys.extensionTokenSha256),
    ]).toEqual([true, true]);
  });

  it("makes a different key and token, each 43 URL-safe characters", () => {
    const keys = newKeys(fixedRandom());
    expect([
      keys.signinKey === keys.extensionToken,
      /^[A-Za-z0-9_-]{43}$/.test(keys.signinKey),
      /^[A-Za-z0-9_-]{43}$/.test(keys.extensionToken),
    ]).toEqual([false, true, true]);
  });

  it("gives each SHA-256 as 64 lowercase hex characters, the shape the API's settings require", () => {
    const keys = newKeys(fixedRandom());
    expect(
      [keys.signinKeySha256, keys.extensionTokenSha256].map((h) => /^[0-9a-f]{64}$/.test(h)),
    ).toEqual([true, true]);
  });

  it("uses real randomness by default, so two runs never match", () => {
    const [first, second] = [newKeys(), newKeys()];
    expect(first.signinKey === second.signinKey).toBe(false);
  });
});

describe("keysText (NS-295)", () => {
  it("shows the key and token once and the two settings lines to copy", () => {
    const keys = newKeys(fixedRandom());
    const text = keysText(keys);
    expect([
      text.split(keys.signinKey).length - 1,
      text.split(keys.extensionToken).length - 1,
      text.includes(`NORTHSTAR_SIGNIN_KEY_SHA256=${keys.signinKeySha256}`),
      text.includes(`NORTHSTAR_EXTENSION_TOKEN_SHA256=${keys.extensionTokenSha256}`),
      text.includes("Step 1.") && text.includes("Step 2."),
    ]).toEqual([1, 1, true, true, true]);
  });
});

describe("keysText's words (NS-304)", () => {
  it("calls it the extension key, as the extension's options do", () => {
    const text = keysText(newKeys(fixedRandom()));
    expect([text.includes("Extension key:"), /extension token/i.test(text)]).toEqual([true, false]);
  });
});

describe("keysText's restart line (NS-295 slice 3)", () => {
  it("tells you to restart with pnpm start, the one command for everything", () => {
    expect(keysText(newKeys(fixedRandom())).includes("then run: pnpm start")).toBe(true);
  });
});
