import { describe, expect, it } from "vitest";
import * as presets from "../../../packages/domain/src/autonomy-presets";
import * as shared from "../../../packages/domain/src/feature-settings";
import { FEATURE_KEYS, PRESETS } from "./feature-settings";

// The page's settings are a copy of packages/domain's LIVE_FEATURES (NS-319): a setting made live
// there without words here would silently not show, so a change to one without the other fails.
describe("the web's feature settings match packages/domain's live ones (NS-319)", () => {
  it("lists the same settings", () => {
    expect([...FEATURE_KEYS].sort()).toEqual([...shared.LIVE_FEATURES].sort());
  });
});

describe("the web's presets match packages/domain's (NS-351 slice 2)", () => {
  it("lists the same presets in the same order", () => {
    expect([...PRESETS]).toEqual([...presets.AUTONOMY_PRESETS]);
  });
});
