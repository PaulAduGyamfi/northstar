import { describe, expect, it } from "vitest";
import * as shared from "../../../packages/domain/src/footprint";
import * as kit from "../../../packages/profile/src/profile-kit";
import { SITE_WORDS, STATUSES } from "./footprint";
import { KIT_SITE_NAMES } from "./profile-kit";

// The footprint page names every site the API can list (NS-555): its words cover exactly
// packages/domain's FOOTPRINT_SITES, so a new site without words fails here, not on screen.
describe("the web's footprint words match packages/domain's sites", () => {
  it("names the same sites", () => {
    expect(Object.keys(SITE_WORDS)).toEqual([...shared.FOOTPRINT_SITE_KEYS]);
  });

  it("knows the same statuses", () => {
    expect([...STATUSES]).toEqual([...shared.FOOTPRINT_STATUSES]);
  });
});

// The profile kit (NS-559) names every site whose limit the API checks.
describe("the kit's site names match packages/profile's limits", () => {
  it("names the same sites", () => {
    expect(Object.keys(KIT_SITE_NAMES)).toEqual(kit.KIT_LIMITS.map((l) => l.site));
  });
});
