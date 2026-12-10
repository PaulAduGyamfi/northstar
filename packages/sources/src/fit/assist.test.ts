import type { ScoringProfile } from "@northstar/db";
import type { LlmGateway, LlmOutcome } from "@northstar/llm";
import { describe, expect, it } from "vitest";
import { assistFor, hasClaudeKey, jobMatchAssist, MAX_ASSISTS_PER_PASS } from "./assist.js";
import type { Unmatched } from "./match.js";

// Synthetic atoms and requirements only.
const profile: ScoringProfile = {
  sourceId: "source-1",
  atoms: [{ id: "atom-1", what: "Led a team of 4 engineers", how: ["Go"] }],
  skills: ["Go"],
};
const unmatched: Unmatched[] = [{ requirement: "Experience leading teams", kind: "must" }];

// A gateway that answers "no matches" and counts its calls.
function countingGateway() {
  let calls = 0;
  const gateway: LlmGateway = {
    async call<I, O>(_route: unknown, _input: I): Promise<LlmOutcome<O>> {
      calls++;
      return { kind: "Ok", output: { matches: [] } } as unknown as LlmOutcome<O>;
    },
  };
  return { gateway, calls: () => calls };
}

describe("jobMatchAssist", () => {
  it("asks the model for at most the pass's limit of jobs, then keeps the rules score", async () => {
    const { gateway, calls } = countingGateway();
    const assist = jobMatchAssist(gateway, 2);
    const kinds = [];
    for (let i = 0; i < 4; i++) kinds.push((await assist(unmatched, profile)).kind);
    expect([kinds, calls()]).toEqual([["assisted", "assisted", "skipped", "skipped"], 2]);
  });

  it("starts each pass with a fresh limit", async () => {
    const { gateway, calls } = countingGateway();
    await jobMatchAssist(gateway, 1)(unmatched, profile);
    await jobMatchAssist(gateway, 1)(unmatched, profile);
    expect(calls()).toBe(2);
  });

  it("asks at most 20 jobs a pass by default", () => {
    expect(MAX_ASSISTS_PER_PASS).toBe(20);
  });
});

describe("assistFor", () => {
  it("gives no assist and builds no gateway without a Claude key", () => {
    let built = 0;
    const assist = assistFor(false, () => {
      built++;
      return countingGateway().gateway;
    });
    expect([assist, built]).toEqual([undefined, 0]);
  });

  it("gives the assist with a Claude key", () => {
    expect(typeof assistFor(true, () => countingGateway().gateway)).toBe("function");
  });
});

describe("hasClaudeKey", () => {
  it("counts only a key that is set and isn't the example file's placeholder", () => {
    expect(
      [undefined, "", "  ", "change-me", "sk-ant-change-me", "test-key"].map(hasClaudeKey),
    ).toEqual([false, false, false, false, false, true]);
  });
});
