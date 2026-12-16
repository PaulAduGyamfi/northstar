import { readFileSync } from "node:fs";
import { repostScore } from "@northstar/sources";
import { expect, it } from "vitest";
import { readPairs, shingleSaysDuplicate } from "./dupes.js";

it("measures local repost suggestions separately from automatic merges", () => {
  const result = readPairs(
    readFileSync(new URL("../job-embed/pairs.jsonl", import.meta.url), "utf8"),
  );
  if (!result.ok) throw new Error(result.problem);
  const wrong = result.pairs.filter((p) => p.label === "different");
  expect(wrong.filter(shingleSaysDuplicate)).toEqual([]);
  expect(wrong.filter((p) => repostScore(p.a, p.b) > 0)).toEqual([]);
  const missed = result.pairs.filter((p) => p.label === "duplicate" && !shingleSaysDuplicate(p));
  const recovered = missed.filter((p) => repostScore(p.a, p.b) > 0);
  expect(recovered.length).toBeGreaterThan(0);
});

it.each([
  [
    "Community Nurse",
    "Provide home visits and assess wound healing for older people across the county, working with local clinics.",
    "Active nursing license",
    "Experience with wound care and home visits",
  ],
  [
    "Accountant",
    "Prepare monthly balance sheets and reconcile receipts across three regional offices for the audit team.",
    "Certified public accountant",
    "Experience in regional tax returns and reconciliation",
  ],
  [
    "Museum Educator",
    "Design workshops for primary school children and train gallery volunteers to lead historical tours for families.",
    "Classroom teaching experience",
    "Plan inclusive tours and public history workshops",
  ],
])(
  "recognizes a cross-source %s repost without combining different roles",
  (title, description, first, second) => {
    const a = {
      title,
      description,
      requirements: [first, second],
      location: "Austin, TX",
      company: "Fictional Example",
    };
    const b = {
      ...a,
      description: `Recruiting partner. ${description}`,
      company: "Fictional Example LLC",
      location: "Austin, TX, US",
      requirements: [second, first],
    };
    expect(repostScore(a, b)).toBeGreaterThan(0);
    expect(repostScore(a, { ...b, title: `Senior ${title}` })).toBe(0);
    expect(repostScore(a, { ...b, location: "Dallas, TX" })).toBe(0);
    expect(repostScore(a, { ...b, requirements: ["Evening shifts only"] })).toBe(0);
  },
);

it("keeps two nursing requisitions apart despite otherwise identical text", () => {
  const role = {
    title: "Registered Nurse",
    location: "Austin, TX",
    company: "Example Clinic",
    description:
      "Provide home visits and assess wound healing for older people across the county, working with local clinics.",
    requirements: ["Active nursing license", "Experience with wound care and home visits"],
  };
  const opening = (id: string) => ({
    ...role,
    description: role.description + " Requisition ID: " + id,
  });
  expect(repostScore(opening("RN-142"), opening("RN-143"))).toBe(0);
  expect(repostScore(opening("RN-142"), opening("RN-142"))).toBeGreaterThan(0);
});
