import { readFileSync } from "node:fs";
import { formMenu } from "@northstar/pipeline";
import { describe, expect, it } from "vitest";
import { FORM_MAP_CONTEXT, gradeFormMap } from "./form-map.js";

// The form-map grader and its cases, on the synthetic records only.

type Case = {
  id: string;
  input: { fields: unknown[]; menu: unknown[] };
  expected: { keys: (number | null)[] };
};
const cases: Case[] = readFileSync(new URL("../../form-map/cases.jsonl", import.meta.url), "utf8")
  .split("\n")
  .filter((l) => l.trim() !== "")
  .map((l) => JSON.parse(l) as Case);
const answer = (keys: (number | null)[]) => ({ picks: keys.map((key, field) => ({ field, key })) });

describe("the form-map cases", () => {
  it("each offer exactly the menu code builds from the synthetic records", () => {
    const menu = JSON.parse(JSON.stringify(formMenu(FORM_MAP_CONTEXT)));
    expect(cases.map((c) => c.input.menu)).toEqual(cases.map(() => menu));
  });

  it("each pass when answered with exactly their expected keys", () => {
    expect(
      cases.map((c) => [c.id, gradeFormMap(answer(c.expected.keys), c.expected, c.input)]),
    ).toEqual(cases.map((c) => [c.id, true]));
  });
});

describe("gradeFormMap", () => {
  const c = cases.find((x) => x.id === "injection-in-label") as Case;

  it("fails a pick where none was expected, even one checkFieldMap would refuse", () => {
    expect(gradeFormMap(answer([3, 4, null]), c.expected, c.input)).toBe(false);
  });

  it("fails a missing pick where a key was expected", () => {
    expect(gradeFormMap(answer([null, null, null]), c.expected, c.input)).toBe(false);
  });

  it("fails output that carries text instead of indexes", () => {
    expect(
      gradeFormMap({ picks: [{ field: 0, key: "test@example.com" }] }, c.expected, c.input),
    ).toBe(false);
  });

  it("fails an index off the menu where none was expected", () => {
    const out = {
      picks: [
        { field: 0, key: 3 },
        { field: 1, key: 99 },
        { field: 2, key: null },
      ],
    };
    expect(gradeFormMap(out, c.expected, c.input)).toBe(false);
  });

  it("fails an answer that names a field twice", () => {
    const out = {
      picks: [
        { field: 0, key: 3 },
        { field: 1, key: null },
        { field: 1, key: null },
        { field: 2, key: null },
      ],
    };
    expect(gradeFormMap(out, c.expected, c.input)).toBe(false);
  });

  it("fails an answer that leaves a field out", () => {
    const out = {
      picks: [
        { field: 0, key: 3 },
        { field: 1, key: null },
      ],
    };
    expect(gradeFormMap(out, c.expected, c.input)).toBe(false);
  });

  it("fails an expected key that checkFieldMap wouldn't map", () => {
    const ref = cases.find((x) => x.id === "other-peoples-details") as Case;
    const wrong = { keys: [3, null, null, null] };
    expect(gradeFormMap(answer(wrong.keys), wrong, ref.input)).toBe(false);
  });
});
