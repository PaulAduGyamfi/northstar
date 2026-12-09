import type { PolicyPreview } from "@northstar/db";
import { isPackageRule, type PolicyRule, parsePolicySet } from "@northstar/domain";
import { z } from "zod";
import { type AnyEndpoint, endpoint } from "./endpoint.js";

// Settings → "Send applications for me" (NS-326, APPLY-004): Paul's one auto-approve rule. The
// page edits a single rule named `Strong matches`, saved as a whole set through the Gate's own
// `setApprovalPolicies` (an empty set is "off"). The Gate's evaluator decides each package; this
// file only stores and shows Paul's choice. Session only: only Paul changes the rules. bin.ts
// wires packages/db, tests fake it.

export const RULE_NAME = "Strong matches";

export type SendForMePorts = {
  read: () => Promise<PolicyRule[]>;
  save: (rules: PolicyRule[]) => Promise<void>;
  preview: (rule: PolicyRule) => Promise<PolicyPreview>;
};

// The parts of the rule Paul sets; the name and kind are fixed here.
const RuleInput = z.object({
  minFit: z.number(),
  allowHighConfidenceAnswers: z.boolean(),
  maxFreeTextWords: z.number(),
  maxPerDay: z.number().nullable(),
});
type RuleInput = z.infer<typeof RuleInput>;

const RuleView = z.object({
  minFit: z.number().int(),
  allowHighConfidenceAnswers: z.boolean(),
  maxFreeTextWords: z.number().int(),
  maxPerDay: z.number().int().nullable(),
});

const View = z.object({
  on: z.boolean(),
  rule: RuleView.nullable(),
  // Stored rules the page doesn't edit (none unless something else saved them); the page says so.
  otherRules: z.number().int(),
});

const Preview = z.object({
  looked: z.number().int(),
  wouldSend: z.number().int(),
  days: z.number().int(),
});

const unavailable = { ok: false, status: 503, error: "unavailable" } as const;

// The rule as the Gate stores it, checked by the Gate's own parser: fields named, never values.
function toRule(input: RuleInput): { ok: true; rule: PolicyRule } | { ok: false; fields: string } {
  const candidate = {
    name: RULE_NAME,
    kind: "application_package",
    minFit: input.minFit,
    allowHighConfidenceAnswers: input.allowHighConfidenceAnswers,
    maxFreeTextWords: input.maxFreeTextWords,
    ...(input.maxPerDay === null ? {} : { maxPerDay: input.maxPerDay }),
  };
  const parsed = parsePolicySet([candidate]);
  if (!parsed.ok) {
    const fields = parsed.error.fields.map((f) => f.replace(/^0\./, "")).join(",");
    return { ok: false, fields };
  }
  const [rule] = parsed.value;
  return rule ? { ok: true, rule } : { ok: false, fields: "rule" };
}

// What the page shows: on with its rule, or off.
function view(rules: PolicyRule[]): z.infer<typeof View> {
  // The page's one application rule. Rules for other kinds (ADR-0043) aren't this page's rule.
  const mine = rules.filter(isPackageRule).find((r) => r.name === RULE_NAME) ?? null;
  return {
    on: mine !== null,
    rule:
      mine === null
        ? null
        : {
            minFit: mine.minFit,
            allowHighConfidenceAnswers: mine.allowHighConfidenceAnswers,
            maxFreeTextWords: mine.maxFreeTextWords,
            maxPerDay: mine.maxPerDay ?? null,
          },
    otherRules: rules.filter((r) => isPackageRule(r) && r.name !== RULE_NAME).length,
  };
}

export function sendForMeEndpoints(ports: SendForMePorts): AnyEndpoint[] {
  const read = endpoint({
    method: "GET",
    path: "/settings/send-for-me",
    auth: "session",
    input: z.object({}),
    output: View,
    handler: async () => {
      try {
        return { ok: true, body: view(await ports.read()) };
      } catch {
        return unavailable;
      }
    },
  });

  const save = endpoint({
    method: "POST",
    path: "/settings/send-for-me",
    auth: "session",
    input: z.object({ on: z.boolean(), rule: RuleInput.nullable() }),
    output: View,
    handler: async ({ on, rule }) => {
      let rules: PolicyRule[] = [];
      if (on) {
        if (rule === null) return { ok: false, status: 400, error: "invalid:rule" };
        const checked = toRule(rule);
        if (!checked.ok) return { ok: false, status: 400, error: `invalid:${checked.fields}` };
        rules = [checked.rule];
      }
      try {
        // A whole set, as the Gate stores rules: Paul's one application rule, or none for off,
        // plus his rules for the other kinds (ADR-0043), which this switch never changes.
        const kept = (await ports.read()).filter((r) => !isPackageRule(r));
        rules = [...rules, ...kept];
        await ports.save(rules);
        // The saved set is the whole set now, so it is what the page shows; no read that could
        // fail after the save and say it didn't save.
        return { ok: true, body: view(rules) };
      } catch {
        return unavailable;
      }
    },
  });

  const preview = endpoint({
    method: "POST",
    path: "/settings/send-for-me/preview",
    auth: "session",
    input: z.object({ rule: RuleInput }),
    output: Preview,
    handler: async ({ rule }) => {
      const checked = toRule(rule);
      if (!checked.ok) return { ok: false, status: 400, error: `invalid:${checked.fields}` };
      try {
        return { ok: true, body: await ports.preview(checked.rule) };
      } catch {
        return unavailable;
      }
    },
  });

  return [read, save, preview];
}
