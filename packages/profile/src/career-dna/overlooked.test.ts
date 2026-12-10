import { describe, expect, it } from "vitest";
import { overlookedStrengths } from "./overlooked.js";

const base = {
  linkedin: [
    { id: "li-1", quote: "Led a team of four engineers" },
    { id: "li-2", quote: "Mentored two new hires" },
  ],
  site: [{ id: "site-1", quote: "Built a home weather station" }],
  resumeQuotes: ["Shipped the billing service"],
};

describe("overlookedStrengths", () => {
  it("counts a LinkedIn and a site line not on the resume under the dimension citing them", () => {
    const out = overlookedStrengths({
      ...base,
      dimensions: [
        { key: "leadership", band: "medium", atomIds: ["r-1", "li-1", "li-2", "site-1"] },
      ],
    });
    expect(out).toEqual([{ key: "leadership", band: "medium", linkedin: 2, site: 1 }]);
  });

  it("leaves out a line that is on the resume in another case and spacing", () => {
    const out = overlookedStrengths({
      ...base,
      resumeQuotes: ["  led a TEAM of   four engineers "],
      dimensions: [{ key: "leadership", band: "low", atomIds: ["li-1", "li-2"] }],
    });
    expect(out).toEqual([{ key: "leadership", band: "low", linkedin: 1, site: 0 }]);
  });

  it("counts an id that is neither a LinkedIn nor a site line nowhere", () => {
    const out = overlookedStrengths({
      ...base,
      dimensions: [{ key: "engineering", band: "high", atomIds: ["r-1", "gone-1"] }],
    });
    expect(out).toEqual([]);
  });

  it("leaves out a dimension with not enough evidence", () => {
    const out = overlookedStrengths({
      ...base,
      dimensions: [{ key: "leadership", band: "not_enough", atomIds: ["li-1"] }],
    });
    expect(out).toEqual([]);
  });

  it("counts an id cited twice once and keeps report order", () => {
    const out = overlookedStrengths({
      ...base,
      dimensions: [
        { key: "communication", band: "low", atomIds: ["li-2", "li-2"] },
        { key: "leadership", band: "medium", atomIds: ["site-1"] },
      ],
    });
    expect(out).toEqual([
      { key: "communication", band: "low", linkedin: 1, site: 0 },
      { key: "leadership", band: "medium", linkedin: 0, site: 1 },
    ]);
  });
});
