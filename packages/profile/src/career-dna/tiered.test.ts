import { expect, it } from "vitest";
import { buildCareerDna } from "./report.js";

it("keeps learning out of confidence bands and ignores unselected course text", () => {
  const courses = Array.from({ length: 15 }, (_, i) => ({
    id: String(i),
    what: "AWS",
    how: ["AWS"],
    sourceQuote: "built",
    evidenceTier: "coursework" as const,
  }));
  const first = buildCareerDna({ atoms: courses, stories: [] });
  expect(first.rubricVersion).toBe(2);
  expect(first.dimensions.find((d) => d.key === "engineering")?.evidenceCount).toBe(0);
  expect(first.dimensions.find((d) => d.key === "infrastructure")?.points).toBeNull();
  const full = courses
    .slice(0, 3)
    .map((a) => ({ ...a, id: a.id + "p", evidenceTier: "verified_credential" as const }));
  const next = buildCareerDna({ atoms: [...full, ...courses], stories: [] });
  expect(next.dimensions.find((d) => d.key === "infrastructure")).toMatchObject({
    points: 4,
    band: "low",
  });
});
