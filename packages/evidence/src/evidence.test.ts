import { expect, it } from "vitest";
import { proposal, review, snapshot, sources } from "./index.js";

const course = {
  sourceKind: "college",
  externalId: "class-101",
  title: "Financial planning",
  skills: ["Accounting"],
  metadata: { institution: "Example University" },
};
it("accepts the closed connector vocabulary without accepting arbitrary fields", () => {
  for (const sourceKind of sources.options)
    expect(proposal.safeParse({ ...course, sourceKind }).success).toBe(true);
  for (const bad of [
    { metadata: { gpa: 3 } },
    { skills: ["https://example.com/?key=private"] },
    { externalId: "x?token=y" },
    { title: "Student ID: 123456" },
    { evidenceTier: "production" },
    { sourceKind: "other" },
  ])
    expect(proposal.safeParse({ ...course, ...bad }).success).toBe(false);
});
it("binds reviewed skills to a specific candidate and immutable content", () => {
  const p = proposal.parse(course);
  const item = snapshot.parse({
    ...p,
    candidateId: "5028d3e8-d65e-4359-85bf-1325a51fb466",
    contentHash: "a".repeat(64),
    attributionMode: "self_reported",
    evidenceTier: "coursework",
    confirmationState: "pending",
    confirmedSkills: [],
  });
  expect(review(item, ["Accounting"]).confirmedSkills).toEqual(["Accounting"]);
  expect(() => review(item, ["Payroll"])).toThrow();
  for (const bad of [
    { attributionMode: "verified" },
    { evidenceTier: "production" },
    { confirmedSkills: ["Accounting"] },
    { candidateId: "" },
  ])
    expect(snapshot.safeParse({ ...item, ...bad }).success).toBe(false);
});
