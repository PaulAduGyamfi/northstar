import { describe, expect, it } from "vitest";
import { HANDOFF_STOP_WORDS } from "../../../packages/domain/src/feed";
import { REASONS } from "./handoffs";

// NS-432: one stop, one wording. The feed's line for a stop (packages/domain's feed.ts) and the
// "Finish it yourself" card say why in the same words; this app doesn't depend on that package,
// so its copy is held equal here.
describe("the card's stop words match the feed's (NS-432)", () => {
  it("has the same words for every stop reason", () => {
    expect(REASONS).toEqual(HANDOFF_STOP_WORDS);
  });
});
