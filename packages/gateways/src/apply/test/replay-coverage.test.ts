import { describe, expect, it } from "vitest";
import type { DomDocument } from "../browser/collect.js";
import { doc, el, type FakeElement } from "../browser/test/dom.js";
import {
  branchCoverage,
  CORPUS,
  corpusCoverage,
  RECORDED,
  type ReplayVerdict,
  recordedPage,
  replayVerdict,
  VERDICT_CLASSES,
} from "./recorded.js";

// NS-605 (VECTRA Phase 4, item 10): the offline replay corpus's coverage metric, test-only. Every
// shape is replayed through the in-page readers alone (no browser, no network), exactly as
// `recorded.test.ts` / `refuse.test.ts` do. Three things are asserted: each recorded shape's verdict
// is the one it is known to produce; corpus coverage is exactly 100%; and every enumerated reader
// verdict class has at least one synthetic fixture, named as an explicit set rather than a
// loosenable percentage (`.claude/rules/tests.md`: never loosen a threshold).

// Slice 1: the known verdict of each recorded shape, stated here independently of the registry.
const EXPECTED: Record<keyof typeof RECORDED, ReplayVerdict> = {
  greenhouse: { kind: "form_problem", reason: "unnamed_fields" },
  greenhouseBoard2026: { kind: "form_openable" },
  lever: { kind: "challenge", challenge: "captcha" },
  smartrecruiters: { kind: "no_form" },
  ashby: { kind: "no_form" },
  ashby2026: { kind: "no_form" },
};

describe("replayVerdict classifies each recorded shape by the readers alone", () => {
  it.each(Object.keys(EXPECTED) as (keyof typeof RECORDED)[])(
    "replays the %s shape to its known verdict",
    (id) => {
      expect(replayVerdict(RECORDED[id])).toEqual(EXPECTED[id]);
    },
  );
});

// Slice 2: the registry and RECORDED must name the same shapes, and every registered verdict must
// still be the one the live readers produce.
describe("the corpus registry stays in lockstep with RECORDED", () => {
  it("registers exactly the shapes RECORDED exports, no more and no fewer", () => {
    expect(CORPUS.map((e) => e.id).sort()).toEqual(Object.keys(RECORDED).sort());
  });

  it("replays every corpus shape to its registered verdict, so coverage is exactly 100%", () => {
    // Exact counts, not a truthy/>= check: six shapes, six exercised, nothing missing. The literals
    // move with the corpus, so adding a shape forces a conscious update here and in the key set above.
    expect(corpusCoverage()).toEqual({ exercised: 6, total: 6, missing: [] });
  });
});

// Slice 3: branch coverage over the enumerated reader verdict classes. The six corpus shapes cover
// form-openable, no-form, the CAPTCHA handoff and `unnamed_fields`; one synthetic generic form per
// remaining `formProblem` reason covers the rest. These generic forms are newly written here, not
// reused: `combobox`, `no_submit`, `hidden_submit` and `captcha_submit` match forms in
// `refuse.test.ts`; `ambiguous_ids` and `submit_overrides` follow patterns in `combobox.test.ts`;
// `several_submits` is new as a page (`refuse.test.ts` has it only as a `FormFacts` object). None
// imitates an ATS page, so no recording is invented (Paul's term 2).
const SUBMIT = el("button", { type: "submit" });

const genericForm = (...extra: FakeElement[]): DomDocument =>
  doc([
    [
      el("input", { name: "first_name", type: "text", required: "" }),
      el("input", { name: "email", type: "email", required: "" }),
      ...extra,
    ],
  ]);

// One fixture per refusal reason the corpus doesn't already exercise. first_name/email keep each
// form pickable, so `formProblem` (not a no-form handoff) is what the reader returns.
const PROBLEM_FIXTURES: Record<string, DomDocument> = {
  // A react-select dropdown on a non-input the driver can't type into (as `refuse.test.ts`).
  combobox: genericForm(el("button", { name: "country", role: "combobox" }), SUBMIT),
  // Two controls share one id, so filling by id could land in the wrong one (as `combobox.test.ts`).
  ambiguous_ids: genericForm(
    el("input", { id: "dup", type: "text" }),
    el("input", { id: "dup", type: "text" }),
    SUBMIT,
  ),
  // A submit that overrides how the form is sent (`formaction`), as `combobox.test.ts`.
  submit_overrides: genericForm(el("button", { type: "submit", formaction: "/elsewhere" })),
  // No visible submit control at all (as `refuse.test.ts`).
  no_submit: genericForm(el("button", { type: "button" })),
  // More than one submit, so the driver can't tell which sends the form (new as a page here).
  several_submits: genericForm(SUBMIT, el("button", { type: "submit" })),
  // The one submit is hidden from sight (as `refuse.test.ts`).
  hidden_submit: genericForm(el("button", { type: "submit", hidden: "" })),
  // The one submit is tied to a CAPTCHA script, its id names hCaptcha (as `refuse.test.ts`).
  captcha_submit: genericForm(el("button", { type: "submit", id: "hcaptchaSubmitBtn" })),
};

// The 11 verdict classes written out as an INDEPENDENT literal, so the branch assertion never
// compares the metric with itself: deleting a class from `VERDICT_CLASSES` (recorded.ts) makes
// `covered` fall short of this list and fail, rather than both sides shrinking together.
const EXPECTED_CLASSES: readonly string[] = [
  "form_openable",
  "no_form",
  "challenge:captcha",
  "form_problem:unnamed_fields",
  "form_problem:combobox",
  "form_problem:ambiguous_ids",
  "form_problem:submit_overrides",
  "form_problem:no_submit",
  "form_problem:several_submits",
  "form_problem:hidden_submit",
  "form_problem:captcha_submit",
];

describe("branch coverage names every reader verdict class with a synthetic fixture", () => {
  // The six corpus shapes plus one generic form per remaining refusal reason.
  const fixtures: DomDocument[] = [
    ...(Object.keys(RECORDED) as (keyof typeof RECORDED)[]).map((k) => recordedPage(RECORDED[k])),
    ...Object.values(PROBLEM_FIXTURES),
  ];

  it("declares exactly the known universe of verdict classes by name", () => {
    expect([...VERDICT_CLASSES]).toEqual(EXPECTED_CLASSES);
  });

  it("covers exactly the enumerated universe, with none uncovered and nothing unlisted", () => {
    // `covered` is checked against the independent literal, never `VERDICT_CLASSES` itself, so a
    // dropped class fails here; `unexpected` catches any verdict a fixture produces off the list.
    expect(branchCoverage(fixtures)).toEqual({
      covered: EXPECTED_CLASSES,
      uncovered: [],
      unexpected: [],
    });
    // Optional test-time summary line; the metric is never stored, logged or emitted as a span.
    console.info(
      `NS-605 replay coverage: corpus ${corpusCoverage().exercised}/${corpusCoverage().total}, ` +
        `branches ${branchCoverage(fixtures).covered.length}/${VERDICT_CLASSES.length}`,
    );
  });

  it("surfaces a verdict outside the universe as unexpected, never silently discarded", () => {
    // A lone password field reads as a login challenge — a real reader verdict deliberately left out
    // of the ATS application-page universe. If one ever reaches the corpus it must fail, not vanish.
    const loginPage = doc([], { others: [el("input", { type: "password" })] });
    expect(branchCoverage([loginPage]).unexpected).toEqual(["challenge:login"]);
  });
});
