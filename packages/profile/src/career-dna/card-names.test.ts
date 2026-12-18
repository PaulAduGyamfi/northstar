import { CARD_ARCHETYPE_LABELS, CARD_DIMENSION_NAMES } from "@northstar/domain";
import { describe, expect, it } from "vitest";
import { ARCHETYPE_LABELS } from "./archetype.js";
import { CAREER_DNA_RUBRIC } from "./rubric.js";

// The share card (NS-525) names archetypes and dimensions only from packages/domain's fixed
// tables. If the rubric or the archetype table changes, these fail until the card's tables follow.

describe("the share card's public names (NS-525)", () => {
  it("are exactly the rubric's dimension names", () => {
    expect(CARD_DIMENSION_NAMES).toEqual(
      Object.fromEntries(CAREER_DNA_RUBRIC.dimensions.map((d) => [d.key, d.label])),
    );
  });

  it("are exactly the archetype table's labels", () => {
    expect([...CARD_ARCHETYPE_LABELS].sort()).toEqual([...ARCHETYPE_LABELS].sort());
  });
});
