import { describe, expect, it } from "vitest";
import type { StoredAnswer } from "./answers";
import { eligibility, initialCountry } from "./eligibility";

const saved: StoredAnswer[] = [
  { field: "work_authorization", qualifier: "United States", value: "yes" },
  { field: "needs_sponsorship", qualifier: "", value: "no" },
  { field: "needs_sponsorship_future", qualifier: "Canada", value: "yes" },
];

describe("the country review", () => {
  it("never fills a country from a different one or a legacy answer", () => {
    expect(initialCountry([])).toBe("");
    expect(eligibility(saved, "United States")).toEqual({ work_authorization: "yes" });
    expect(eligibility(saved, "Canada")).toEqual({ needs_sponsorship_future: "yes" });
  });
  it("does not choose for someone with conflicting answers", () => {
    expect(
      eligibility(
        [...saved, { field: "work_authorization", qualifier: "US", value: "no" }],
        "United States",
      ),
    ).toEqual({});
    expect(initialCountry(saved.slice(0, 2))).toBe("United States");
  });
});
