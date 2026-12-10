import { describe, expect, it } from "vitest";
import { OverlookedBody, overlookedRow } from "./career-overlooked";

const row = (linkedin: number, site: number) =>
  overlookedRow({ key: "leadership", label: "Leadership", band: "medium", linkedin, site });

describe("overlookedRow", () => {
  it("words lines from both places", () => {
    expect(row(2, 1)).toEqual({
      key: "leadership",
      name: "Leadership",
      why: "2 lines from your LinkedIn and 1 from your website back this. They aren't on your resume yet.",
    });
  });

  it("words one LinkedIn line", () => {
    expect(row(1, 0).why).toBe(
      "1 line from your LinkedIn backs this. It isn't on your resume yet.",
    );
  });

  it("words website lines alone", () => {
    expect(row(0, 3).why).toBe(
      "3 lines from your website back this. They aren't on your resume yet.",
    );
  });
});

describe("OverlookedBody", () => {
  it("refuses a band the page can't word", () => {
    const bad = { strengths: [{ key: "a", label: "A", band: "not_enough", linkedin: 1, site: 0 }] };
    expect(OverlookedBody.safeParse(bad).success).toBe(false);
  });
});
