import type { LlmGateway } from "@northstar/llm";
import { describe, expect, it } from "vitest";
import { registry } from "./routes.js";

// A gateway that must never be called: an empty case list asks it nothing.
const noCalls = {
  call: () => {
    throw new Error("no call expected");
  },
} as unknown as LlmGateway;

// Each route's model, by ADR-0076's "Moves". A route moves only with its eval re-recorded on the
// new tier at or above its Opus baseline (NS-480); anything else stays on claude-opus-5-5.
const EARNED: Record<string, string> = {
  "answer-draft": "claude-sonnet-5-5",
  "cover-letter": "claude-sonnet-5-5",
  "form-map": "claude-opus-5-5",
  "interview-brief-summary": "claude-sonnet-5-5",
  "job-extract": "claude-haiku-5-5",
  "job-match": "claude-haiku-5-5",
  "mail-classify": "claude-opus-5-5",
  "positioning-thesis": "claude-sonnet-5-5",
  "profile-extract": "claude-sonnet-5-5",
  "question-confirm": "claude-haiku-5-5",
  "recruiter-extract": "claude-haiku-5-5",
  "reply-draft": "claude-opus-5-5",
  "resume-tailor": "claude-sonnet-5-5",
  "story-draft": "claude-opus-5-5",
  // NS-501: on the default tier until a real recording earns a move (wave 2).
  "udemy-section-skills": "claude-opus-5-5",
  "verification-extract": "claude-haiku-5-5",
};

describe("route tiers (ADR-0076)", () => {
  it("runs each registered route on the tier its re-recorded eval earned", async () => {
    const reports = await Promise.all(
      Object.values(registry).map(async (entry) => [
        entry.name,
        (await entry.run(noCalls, [])).model,
      ]),
    );
    expect(Object.fromEntries(reports)).toEqual(EARNED);
  });
});
