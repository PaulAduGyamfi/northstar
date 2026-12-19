import { expect, it } from "vitest";
import type { Snapshot } from "./index.js";
import { strongest, weights } from "./weight.js";

const row: Snapshot = {
  candidateId: "c",
  sourceKind: "college",
  externalId: "a",
  contentHash: "b",
  title: "Math",
  skills: ["SQL", "Tax"],
  metadata: {},
  attributionMode: "self_reported",
  confirmationState: "confirmed",
  confirmedSkills: ["SQL"],
  evidenceTier: "coursework",
};
it("counts only current, confirmed skill evidence for one candidate", () => {
  const rows: Snapshot[] = [
    { ...row, confirmationState: "pending" },
    { ...row, expiresAt: "2026-01-01" },
    { ...row, issuedAt: "2028-01-01" },
    { ...row, candidateId: "b" },
    { ...row, confirmationState: "superseded" },
  ];
  expect(strongest(rows, "c", "2026-01-02")).toEqual([]);
  expect(strongest(Array(50).fill(row), "c", "2026-01-02")).toEqual([
    { skill: "SQL", weight: 35, tier: "coursework", contentHash: "b" },
  ]);
});
it("selects the strongest evidence independently of order and without pooling course points", () => {
  const project: Snapshot = {
    ...row,
    evidenceTier: "applied_project",
    sourceKind: "capstone",
    confirmedSkills: ["sql"],
  };
  for (const items of [
    [row, project],
    [project, row],
  ])
    expect(strongest(items, "c", "2026-01-02")[0]?.weight).toBe(70);
  expect(weights).toEqual({
    learning: 15,
    coursework: 35,
    applied_project: 70,
    verified_credential: 100,
    production: 100,
  });
});
