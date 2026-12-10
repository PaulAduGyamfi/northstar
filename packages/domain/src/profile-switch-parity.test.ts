import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { PROFILE_SEND_SWITCH } from "./approval.js";

// The web app keeps its own copy of the built-in rule's switch name (`PROFILE_SWITCH`,
// apps/web/src/send-for-me.ts), because it doesn't depend on this package. "Send applications for
// me" flips that switch and reads its state from Status, so the two must agree (NS-416). This
// reads the web file as text only. Change both together.

const WEB_SEND = new URL("../../../apps/web/src/send-for-me.ts", import.meta.url);

describe("PROFILE_SEND_SWITCH parity with the web app", () => {
  it("names the same switch as Send applications for me", () => {
    const source = readFileSync(WEB_SEND, "utf8");
    expect(source.match(/export const PROFILE_SWITCH = "([^"]+)"/)?.[1]).toBe(PROFILE_SEND_SWITCH);
  });
});
