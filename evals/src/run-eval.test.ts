import { describe, expect, it } from "vitest";
import { compareToBaseline } from "./baseline.js";
import { exactField, fieldsSubset, schemaOnly } from "./graders.js";
import { alwaysRemoteGateway, testCases, testEval } from "./test/test-eval.js";

describe("graders", () => {
  it("fieldsSubset passes when every expected field matches", () => {
    expect(fieldsSubset({ label: "remote", confidence: 0.2 }, { label: "remote" })).toBe(true);
    expect(fieldsSubset({ label: "onsite", confidence: 0.2 }, { label: "remote" })).toBe(false);
  });

  it("fieldsSubset compares nested values by content", () => {
    expect(fieldsSubset({ tags: ["a", "b"] }, { tags: ["a", "b"] })).toBe(true);
    expect(fieldsSubset({ tags: ["a"] }, { tags: ["a", "b"] })).toBe(false);
  });

  it("exactField compares one named field", () => {
    const grade = exactField("label");
    expect(grade({ label: "remote" }, { label: "remote" })).toBe(true);
    expect(grade({ label: "remote" }, { label: "onsite" })).toBe(false);
  });

  it("schemaOnly passes any output that reached it (the gateway already checked the schema)", () => {
    expect(schemaOnly({ anything: 1 }, {})).toBe(true);
  });
});

describe("runEval", () => {
  it("reports exact pass counts, per-case results, tokens and cost", async () => {
    const report = await testEval.run(alwaysRemoteGateway, testCases);
    expect(report).toEqual({
      route: "test-classify",
      promptVersion: 1,
      model: "claude-opus-5-5",
      passed: 2,
      total: 3,
      inputTokens: 300,
      outputTokens: 30,
      costUsd: 0.0018,
      cases: [
        { id: "remote-1", outcome: "Ok", passed: true },
        { id: "remote-2", outcome: "Ok", passed: true },
        { id: "onsite-1", outcome: "Ok", passed: false },
      ],
    });
  });
});

describe("compareToBaseline", () => {
  const report = {
    route: "test-classify",
    promptVersion: 1,
    model: "claude-opus-5-5",
    passed: 2,
    total: 3,
    inputTokens: 300,
    outputTokens: 30,
    costUsd: 0.0018,
    cases: [],
  };
  const baseline = (passed: number, total = 3) => ({
    passed,
    total,
    model: "claude-opus-5-5",
    promptVersion: 1,
    date: "2026-11-24",
  });

  it("fails when the pass count drops below the baseline", () => {
    expect(compareToBaseline(report, baseline(3))).toEqual({
      pass: false,
      line: "test-classify: 2/3 passed, baseline 3/3: BELOW BASELINE",
    });
  });

  it("passes when the pass count equals or beats the baseline", () => {
    expect(compareToBaseline(report, baseline(2)).pass).toBe(true);
    expect(compareToBaseline(report, baseline(1))).toEqual({
      pass: true,
      line: "test-classify: 2/3 passed, baseline 1/3: ok",
    });
  });

  it("fails when the number of cases changed, so the baseline must be redone", () => {
    expect(compareToBaseline(report, baseline(2, 4))).toEqual({
      pass: false,
      line: "test-classify: 2/3 passed, baseline 2/4: CASE COUNT CHANGED, re-baseline with --live",
    });
  });
});

describe("the cost gate (NS-362)", () => {
  // 300 in / 30 out and $0.0018, against a baseline that recorded its own.
  const report = {
    route: "test-classify",
    promptVersion: 1,
    model: "claude-opus-5-5",
    passed: 2,
    total: 3,
    inputTokens: 300,
    outputTokens: 30,
    costUsd: 0.0018 as number | null,
    cases: [],
  };
  const baseline = (inputTokens: number, outputTokens: number, costUsd: number | null) => ({
    passed: 2,
    total: 3,
    model: "claude-opus-5-5",
    promptVersion: 1,
    date: "2026-11-24",
    inputTokens,
    outputTokens,
    costUsd,
  });

  it("fails when the tokens rose more than a quarter over the baseline, saying by how much", () => {
    expect(compareToBaseline(report, baseline(200, 20, 0.0018))).toEqual({
      pass: false,
      line: "test-classify: 2/3 passed, baseline 2/3: TOKENS UP 50% over the baseline (220 to 330)",
    });
  });

  it("fails when the cost rose more than a quarter over the baseline", () => {
    expect(compareToBaseline(report, baseline(300, 30, 0.001))).toEqual({
      pass: false,
      line: "test-classify: 2/3 passed, baseline 2/3: COST UP 80% over the baseline ($0.001 to $0.0018)",
    });
  });

  it("passes a rise within the limit, exactly at it, and any drop", () => {
    expect([
      compareToBaseline(report, baseline(280, 30, 0.0017)).pass,
      compareToBaseline(report, baseline(240, 24, 0.00144)).pass,
      compareToBaseline(report, baseline(900, 90, 0.01)).pass,
      // Exactly 25% up, where 0.0012 × 1.25 falls just short of 0.0015 in floating point.
      compareToBaseline({ ...report, costUsd: 0.0015 }, baseline(300, 30, 0.0012)).pass,
    ]).toEqual([true, true, true, true]);
  });

  it("never fails on cost when this run's cost is unknown, or the baseline's", () => {
    expect([
      compareToBaseline({ ...report, costUsd: null }, baseline(300, 30, 0.0001)).pass,
      compareToBaseline(report, baseline(300, 30, null)).pass,
    ]).toEqual([true, true]);
  });

  it("checks nothing but passes for a baseline from before it held tokens and cost", () => {
    expect(
      compareToBaseline(report, {
        passed: 2,
        total: 3,
        model: "claude-opus-5-5",
        promptVersion: 1,
        date: "2026-11-24",
      }),
    ).toEqual({ pass: true, line: "test-classify: 2/3 passed, baseline 2/3: ok" });
  });
});
