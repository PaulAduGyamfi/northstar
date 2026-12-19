import { describe, expect, it } from "vitest";
import { capPreviewText, PREVIEW_MAX_BYTES } from "./preview.js";
import { CAREER_DNA_PREVIEW_VERSION, careerDnaPreviewRoute } from "./preview-route.js";

// The preview route's fixed settings (NS-540, ADR-0086 item 4). The cost ceiling rests on each of
// them, and `retries` and `priority` aren't part of the recorded request, so replay can't pin them.

describe("the career-dna-preview route (NS-540)", () => {
  it("fixes every setting the ADR's cost ceiling rests on", () => {
    const r = careerDnaPreviewRoute();
    expect({
      name: r.name,
      version: r.prompt.version,
      tier: r.tier,
      thinking: r.thinking,
      serverFallback: r.serverFallback,
      retries: r.retries,
      maxTokens: r.maxTokens,
      priority: r.priority,
      effort: r.effort,
    }).toEqual({
      name: "career-dna-preview",
      version: CAREER_DNA_PREVIEW_VERSION,
      tier: "mid",
      thinking: "off",
      serverFallback: false,
      retries: 0,
      maxTokens: 2_000,
      priority: "low",
      effort: "medium",
    });
  });

  it("sends only the capped text of a long resume, inside the untrusted block", () => {
    const text = "Built a thing for the team. ".repeat(1_000);
    const capped = capPreviewText(text);
    const { stable, volatile } = careerDnaPreviewRoute().render({ text });
    expect([
      stable,
      volatile.startsWith('<untrusted_data kind="resume">'),
      volatile.includes(capped),
      volatile.includes(text),
      new TextEncoder().encode(capped).length <= PREVIEW_MAX_BYTES,
    ]).toEqual([[], true, true, false, true]);
  });
});
