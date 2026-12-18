import { readFileSync } from "node:fs";
import { sourceCoverage } from "@northstar/sources";
import { expect, it } from "vitest";
import { coverageReport } from "./source-coverage.js";

const sample: unknown = JSON.parse(
  readFileSync(new URL("../source-coverage/sample.json", import.meta.url), "utf8"),
);

it("compares unique relevant openings against a reference including missed jobs", () => {
  const report = sourceCoverage(sample);
  expect(report.relevant).toBe(5);
  expect(report.current).toMatchObject({ matched: 2, underHour: 0, underDay: 1 });
  expect(report.candidate).toEqual({
    rows: 5,
    unique: 4,
    duplicates: 1,
    matched: 3,
    underHour: 1,
    underDay: 2,
    unknownAge: 1,
  });
  expect(report.added).toEqual({ matched: 2, underHour: 1, underDay: 1, unknownAge: 1 });
  expect(report.combined).toBe(4);
});

it("keeps future dates out of fresh results and missing denominators out of rates", () => {
  const data = {
    asOf: "2026-01-01T00:00:00Z",
    openings: [{ id: "a", relevant: true, postedAt: "2026-01-02T00:00:00Z" }],
    current: [],
    candidate: ["a", "a"],
  };
  expect(sourceCoverage(data).added).toEqual({
    matched: 1,
    underHour: 0,
    underDay: 0,
    unknownAge: 1,
  });
  const empty = coverageReport({ ...data, openings: [], candidate: [] }).join(" ");
  expect(empty).toContain("n/a");
  expect(empty).not.toMatch(/NaN|Infinity/);
});

it("refuses conflicting labels, malformed timestamps, raw posting text and unreviewed jobs", () => {
  const job = { id: "a", relevant: false, postedAt: null };
  const data = { asOf: "2026-01-01T00:00:00Z", current: ["a"], candidate: [] };
  for (const openings of [
    [],
    [job, job],
    [{ ...job, postedAt: "yesterday" }],
    [{ ...job, text: "description" }],
  ]) {
    expect(() => sourceCoverage({ ...data, openings })).toThrow();
  }
});

it("keeps unknown field names out of direct validation errors", () => {
  expect(() => sourceCoverage({ syntheticPrivateField: true })).toThrow(
    /^Invalid source snapshot$/,
  );
});
