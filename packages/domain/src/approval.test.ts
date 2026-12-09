import { describe, expect, it } from "vitest";
import {
  APPROVAL_KINDS,
  evaluatePolicies,
  type PackageFacts,
  type PolicyRule,
  parsePolicySet,
  revealContentSha256,
} from "./approval.js";

// A package every rule below would auto-approve; each test spoils one fact.
const good: PackageFacts = {
  fit: 91,
  adapter: "known",
  formSeenBefore: true,
  answers: [
    { source: "bank_exact", freeTextWords: 40 },
    { source: "bank_exact", freeTextWords: 0 },
  ],
};

const rule: PolicyRule = {
  name: "strong fit, reused answers",
  kind: "application_package",
  minFit: 85,
  allowHighConfidenceAnswers: false,
  maxFreeTextWords: 100,
};

describe("evaluatePolicies", () => {
  it("auto-approves a package that meets every condition of a rule", () => {
    expect(evaluatePolicies("application_package", good, [rule])).toEqual({
      auto: true,
      rule: "strong fit, reused answers",
    });
  });

  it("waits for Paul when there are no policies", () => {
    expect(evaluatePolicies("application_package", good, [])).toEqual({
      auto: false,
      why: "no_policies",
    });
  });

  it("waits for Paul on every kind other than an application package", () => {
    for (const kind of APPROVAL_KINDS.filter((k) => k !== "application_package")) {
      expect(evaluatePolicies(kind, good, [rule])).toEqual({ auto: false, why: "never_auto" });
    }
  });

  it("waits for Paul when the package has no facts", () => {
    expect(evaluatePolicies("application_package", null, [rule])).toEqual({
      auto: false,
      why: "missing_facts",
    });
  });

  it("names a fit below the minimum", () => {
    expect(evaluatePolicies("application_package", { ...good, fit: 84 }, [rule])).toEqual({
      auto: false,
      why: [{ rule: rule.name, failed: ["fit"] }],
    });
  });

  it("treats a missing fit score as failing the fit condition", () => {
    expect(evaluatePolicies("application_package", { ...good, fit: null }, [rule])).toEqual({
      auto: false,
      why: [{ rule: rule.name, failed: ["fit"] }],
    });
  });

  it("names the generic adapter", () => {
    expect(
      evaluatePolicies("application_package", { ...good, adapter: "generic" }, [rule]),
    ).toEqual({ auto: false, why: [{ rule: rule.name, failed: ["adapter"] }] });
  });

  it("names a form shape never seen before", () => {
    expect(
      evaluatePolicies("application_package", { ...good, formSeenBefore: false }, [rule]),
    ).toEqual({ auto: false, why: [{ rule: rule.name, failed: ["form_seen_before"] }] });
  });

  it("names a new answer", () => {
    const facts = { ...good, answers: [{ source: "new" as const, freeTextWords: 10 }] };
    expect(evaluatePolicies("application_package", facts, [rule])).toEqual({
      auto: false,
      why: [{ rule: rule.name, failed: ["answers_reused"] }],
    });
  });

  it("refuses a high-confidence answer unless the rule allows it", () => {
    const facts = {
      ...good,
      answers: [{ source: "bank_high_confidence" as const, freeTextWords: 10 }],
    };
    expect(evaluatePolicies("application_package", facts, [rule])).toEqual({
      auto: false,
      why: [{ rule: rule.name, failed: ["answers_reused"] }],
    });
    expect(
      evaluatePolicies("application_package", facts, [
        { ...rule, allowHighConfidenceAnswers: true },
      ]),
    ).toEqual({ auto: true, rule: rule.name });
  });

  it("names a free-text answer longer than the limit", () => {
    const facts = { ...good, answers: [{ source: "bank_exact" as const, freeTextWords: 101 }] };
    expect(evaluatePolicies("application_package", facts, [rule])).toEqual({
      auto: false,
      why: [{ rule: rule.name, failed: ["free_text_length"] }],
    });
  });

  it("passes a rule under its daily limit and names the limit once it is reached (NS-326)", () => {
    const capped = { ...rule, maxPerDay: 2 };
    expect([
      evaluatePolicies("application_package", good, [capped], 1),
      evaluatePolicies("application_package", good, [capped], 2),
    ]).toEqual([
      { auto: true, rule: rule.name },
      { auto: false, why: [{ rule: rule.name, failed: ["daily_limit"] }] },
    ]);
  });

  it("ignores today's count for a rule with no daily limit", () => {
    expect(evaluatePolicies("application_package", good, [rule], 50)).toEqual({
      auto: true,
      rule: rule.name,
    });
  });

  it("never approves a package that creates an account, and still approves one that signs in (NS-322)", () => {
    expect([
      evaluatePolicies("application_package", { ...good, newAccount: true }, [rule]),
      evaluatePolicies("application_package", { ...good, newAccount: false }, [rule]),
    ]).toEqual([
      { auto: false, why: [{ rule: rule.name, failed: ["new_account"] }] },
      { auto: true, rule: rule.name },
    ]);
  });

  it("uses the first rule that matches and reports every rule that failed", () => {
    const strict = { ...rule, name: "strict", minFit: 95 };
    const loose = { ...rule, name: "loose", minFit: 90 };
    expect(evaluatePolicies("application_package", good, [strict, loose])).toEqual({
      auto: true,
      rule: "loose",
    });
    expect(evaluatePolicies("application_package", { ...good, fit: 80 }, [strict, loose])).toEqual({
      auto: false,
      why: [
        { rule: "strict", failed: ["fit"] },
        { rule: "loose", failed: ["fit"] },
      ],
    });
  });
});

describe("rules for prep plans, answers and nudges (ADR-0043)", () => {
  const prepRule: PolicyRule = { name: "prep", kind: "prep_plan" };
  const answerRule: PolicyRule = { name: "answers", kind: "answer", maxPerDay: 2 };
  const nudgeRule: PolicyRule = { name: "nudges", kind: "follow_up_nudge", maxPerDay: 2 };
  const all = [rule, prepRule, answerRule, nudgeRule];

  it("approves each kind the Gate found eligible when its rule is set", () => {
    expect([
      evaluatePolicies("prep_plan", null, all, 0, "prep_plan"),
      evaluatePolicies("answer", null, all, 0, "answer"),
      evaluatePolicies("email_reply", null, all, 0, "follow_up_nudge"),
    ]).toEqual([
      { auto: true, rule: "prep" },
      { auto: true, rule: "answers" },
      { auto: true, rule: "nudges" },
    ]);
  });

  it("waits for Paul when the Gate didn't find the request eligible", () => {
    expect(
      (["prep_plan", "email_reply"] as const).map((k) => evaluatePolicies(k, null, all)),
    ).toEqual([
      { auto: false, why: "never_auto" },
      { auto: false, why: "never_auto" },
    ]);
  });

  it("never lets eligibility for one kind approve a request of another", () => {
    expect([
      evaluatePolicies("email_reply", null, all, 0, "prep_plan"),
      evaluatePolicies("answer", null, all, 0, "follow_up_nudge"),
      evaluatePolicies("outreach", null, all, 0, "follow_up_nudge"),
    ]).toEqual([
      { auto: false, why: "never_auto" },
      { auto: false, why: "never_auto" },
      { auto: false, why: "never_auto" },
    ]);
  });

  it("waits for Paul with no rule of the eligible kind, even with other rules set", () => {
    expect(evaluatePolicies("prep_plan", null, [rule, nudgeRule], 0, "prep_plan")).toEqual({
      auto: false,
      why: "no_policies",
    });
  });

  it("holds a rule to its daily limit", () => {
    expect(evaluatePolicies("email_reply", null, all, 2, "follow_up_nudge")).toEqual({
      auto: false,
      why: [{ rule: "nudges", failed: ["daily_limit"] }],
    });
  });

  it("never approves a package through another kind's rule", () => {
    expect(evaluatePolicies("application_package", good, [prepRule, nudgeRule])).toEqual({
      auto: false,
      why: "no_policies",
    });
  });

  it("keeps answers, vault reveals, outreach, profile fixes and growth plans waiting whatever the rules", () => {
    for (const kind of [
      "answer",
      "vault_reveal",
      "outreach",
      "profile_fix",
      "growth_plan",
    ] as const) {
      for (const eligible of ["prep_plan", "follow_up_nudge"] as const) {
        expect(evaluatePolicies(kind, good, all, 0, eligible)).toEqual({
          auto: false,
          why: "never_auto",
        });
      }
    }
  });

  it("parses a set mixing every kind of rule", () => {
    expect(parsePolicySet(all)).toEqual({ ok: true, value: all });
  });

  it("refuses a kind rule with package conditions on it", () => {
    expect(parsePolicySet([{ name: "x", kind: "prep_plan", minFit: 80 }]).ok).toBe(false);
  });

  it("allows an answer rule but only for a Gate-eligible draft", () => {
    expect(parsePolicySet([{ name: "x", kind: "answer" }]).ok).toBe(true);
    expect(evaluatePolicies("answer", null, all)).toEqual({ auto: false, why: "never_auto" });
    expect(evaluatePolicies("answer", null, all, 2, "answer")).toEqual({
      auto: false,
      why: [{ rule: "answers", failed: ["daily_limit"] }],
    });
  });
});

describe("parsePolicySet", () => {
  it("accepts a valid set", () => {
    expect(parsePolicySet([rule])).toEqual({ ok: true, value: [rule] });
  });

  it("refuses a rule for any kind other than an application package", () => {
    const result = parsePolicySet([{ ...rule, kind: "email_reply" }]);
    expect(result).toEqual({ ok: false, error: { kind: "InvalidPolicySet", fields: ["0.kind"] } });
  });

  it("refuses two rules with the same name", () => {
    const result = parsePolicySet([rule, { ...rule, minFit: 90 }]);
    expect(result).toEqual({ ok: false, error: { kind: "InvalidPolicySet", fields: [""] } });
  });

  it("still accepts a stored rule from before the daily limit existed", () => {
    expect(parsePolicySet([rule]).ok).toBe(true);
  });

  it("refuses a daily limit under 1 or over 25, naming the field only", () => {
    expect([
      parsePolicySet([{ ...rule, maxPerDay: 0 }]),
      parsePolicySet([{ ...rule, maxPerDay: 26 }]),
      parsePolicySet([{ ...rule, maxPerDay: 3 }]).ok,
    ]).toEqual([
      { ok: false, error: { kind: "InvalidPolicySet", fields: ["0.maxPerDay"] } },
      { ok: false, error: { kind: "InvalidPolicySet", fields: ["0.maxPerDay"] } },
      true,
    ]);
  });

  it("refuses a minimum fit above 100", () => {
    const result = parsePolicySet([{ ...rule, minFit: 101 }]);
    expect(result).toEqual({
      ok: false,
      error: { kind: "InvalidPolicySet", fields: ["0.minFit"] },
    });
  });
});

describe("vault reveals (NS-182, ADR-0024)", () => {
  it("are never auto-approved", () => {
    expect(evaluatePolicies("vault_reveal", null, [])).toEqual({ auto: false, why: "never_auto" });
  });

  it("name their tenant through a content hash that differs per tenant and never changes", () => {
    const acme = revealContentSha256("workday:acme");
    expect([
      acme === revealContentSha256("workday:acme"),
      acme === revealContentSha256("workday:globex"),
      /^[0-9a-f]{64}$/.test(acme),
    ]).toEqual([true, false, true]);
  });
});
