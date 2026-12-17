import type { LlmGateway } from "@northstar/llm";
import { describe, expect, it } from "vitest";
import { registry } from "./routes.js";

// A gateway that must never be called: an empty case list asks it nothing.
const noCalls = {
  call: () => {
    throw new Error("no call expected");
  },
} as unknown as LlmGateway;

describe("route tiers (ADR-0076)", () => {
  it("keeps every registered route on the default model until its eval is re-recorded", async () => {
    const reports = await Promise.all(
      Object.values(registry).map(async (entry) => [
        entry.name,
        (await entry.run(noCalls, [])).model,
      ]),
    );
    expect(Object.fromEntries(reports)).toEqual(
      Object.fromEntries(Object.keys(registry).map((name) => [name, "claude-opus-5-5"])),
    );
  });
});
