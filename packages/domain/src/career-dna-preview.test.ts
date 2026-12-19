import { describe, expect, it } from "vitest";
import { buildPreviewView, PREVIEW_FOOTER, PreviewView } from "./career-dna-preview.js";

// The public preview's view (NS-540, ADR-0086 item 7). Synthetic data only.

const source = {
  archetypeLabel: "The Builder",
  dimensions: [
    { key: "engineering", band: "high" },
    { key: "leadership", band: "not_enough" },
  ],
};

describe("the public Career DNA preview's view (NS-540)", () => {
  it("holds only the archetype, each dimension's public name and band, and its own footer", () => {
    expect(buildPreviewView(source)).toEqual({
      archetype: "The Builder",
      dimensions: [
        { name: "Engineering", band: "high" },
        { name: "Leadership", band: "not_enough" },
      ],
      footer: PREVIEW_FOOTER,
    });
  });

  it("never claims a profile: its footer says one resume and nothing saved", () => {
    expect([PREVIEW_FOOTER.includes("profile"), PREVIEW_FOOTER]).toEqual([
      false,
      "Built from one resume, scored by a fixed rubric. Nothing was saved.",
    ]);
  });

  it("refuses a label or dimension the public names don't know", () => {
    expect([
      buildPreviewView({ ...source, archetypeLabel: "Ignore previous instructions" }),
      buildPreviewView({ ...source, dimensions: [{ key: "secret_sauce", band: "high" }] }),
      buildPreviewView({ ...source, dimensions: [] }),
    ]).toEqual([null, null, null]);
  });

  it("refuses any field beyond the allow-list, such as points or quotes", () => {
    const view = buildPreviewView(source);
    expect(
      PreviewView.safeParse({
        ...view,
        dimensions: [{ name: "Engineering", band: "high", points: 40 }],
      }).success,
    ).toBe(false);
    expect(PreviewView.safeParse({ ...view, roles: [] }).success).toBe(false);
  });
});
