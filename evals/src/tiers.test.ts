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
  // A route leaves the default only through ADR-0076 item 6; each move is listed here.
  const MOVED: Readonly<Record<string, string>> = { "mail-classify": "claude-haiku-5-5" };

  it("keeps every registered route on the default model unless ADR-0076 moved it", async () => {
    const reports = await Promise.all(
      Object.values(registry).map(async (entry) => [
        entry.name,
        (await entry.run(noCalls, [])).model,
      ]),
    );
    expect(Object.fromEntries(reports)).toEqual(
      Object.fromEntries(
        Object.keys(registry).map((name) => [name, MOVED[name] ?? "claude-opus-5-5"]),
      ),
    );
  });
});
