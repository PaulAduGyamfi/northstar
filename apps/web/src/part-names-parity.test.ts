import { describe, expect, it } from "vitest";
import * as shared from "../../../packages/domain/src/part-names";
import * as web from "./plain-words";

// The web app's names for Northstar's parts are a copy of packages/domain's (NS-308): the API's
// feed lines use that one, and this app doesn't depend on that package. A change to one table
// without the other fails here.

const CODES = [
  ...Object.keys(shared.PARTS),
  ...Object.keys(shared.SITES).flatMap((s) => [`source:${s}`, `adapter:${s}`, `ats:${s}`]),
  ...Object.keys(shared.ROUTES).map((r) => `agent:${r}`),
  "board:greenhouse:9f1c2b7e-0000-4000-8000-000000000001",
  "source:brand_new",
  "agent:brand-new",
  "something_new",
  "constructor",
];

describe("the web's part names match packages/domain's (NS-308)", () => {
  it("has the same tables and fallbacks", () => {
    expect([web.PARTS, web.SITES, web.ROUTES, web.UNKNOWN_PART, web.UNKNOWN_SITE]).toEqual([
      shared.PARTS,
      shared.SITES,
      shared.ROUTES,
      shared.UNKNOWN_PART,
      shared.UNKNOWN_SITE,
    ]);
  });

  it("names every known code, and unknown ones, the same way", () => {
    expect(CODES.map(web.partName)).toEqual(CODES.map(shared.partName));
    const sites = [...Object.keys(shared.SITES), "brand_new", "toString"];
    expect(sites.map(web.siteName)).toEqual(sites.map(shared.siteName));
  });
});
