import type { LlmGateway } from "@northstar/llm";
import { describe, expect, it } from "vitest";
import { registry } from "./routes.js";
import { TIER_PINS } from "./tier-pins.js";

// A gateway that must never be called: an empty case list asks it nothing.
const noCalls = {
  call: () => {
    throw new Error("no call expected");
  },
} as unknown as LlmGateway;

describe("route tiers (ADR-0076)", () => {
  it("runs each registered route on the tier its re-recorded eval earned", async () => {
    const reports = await Promise.all(
      Object.values(registry).map(async (entry) => [
        entry.name,
        (await entry.run(noCalls, [])).model,
      ]),
    );
    expect(Object.fromEntries(reports)).toEqual(TIER_PINS);
  });
});
