import type { PolicyPreview } from "@northstar/db";
import {
  AUTO_KINDS,
  type AutoKind,
  BUILT_IN_KIND_RULES,
  DEFAULT_ON_KINDS,
  isDefaultOnKind,
  isPackageRule,
  type PolicyRule,
  parsePolicySet,
} from "@northstar/domain";
import { z } from "zod";
import { type AnyEndpoint, endpoint } from "./endpoint.js";

// Settings → "Send applications for me" (NS-326, APPLY-004): Paul's one auto-approve rule. The
// page edits a single rule named `Strong matches`, saved as a whole set through the Gate's own
// `setApprovalPolicies` (an empty set is "off"). The Gate's evaluator decides each package; this
// file only stores and shows Paul's choice. Session only: only Paul changes the rules. bin.ts
// wires packages/db, tests fake it.

export const RULE_NAME = "Strong matches";

// The rule each other kind gets when Paul turns it on (ADR-0043, NS-352 slice 2). One rule per
// kind; the names differ from RULE_NAME, since a set's names must be unique.
export const KIND_RULE_NAMES: Record<AutoKind, string> = {
  prep_plan: "Prep plans",
  follow_up_nudge: "Follow-up emails",
  answer: "Grounded answers",
  recruiter_reply: "Recruiter replies",
};

export type SendForMePorts = {
  read: () => Promise<PolicyRule[]>;
  save: (rules: PolicyRule[]) => Promise<void>;
  preview: (rule: PolicyRule) => Promise<PolicyPreview>;
  // ADR-0053: a fixed-text kind's pause switch (a kill switch; no row is on), read and set by Paul.
  switchOn: (subsystem: string) => Promise<boolean>;
  setSwitch: (subsystem: string, on: boolean) => Promise<void>;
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

const KindState = z.object({
  on: z.boolean(),
  maxPerDay: z.number().int().nullable(),
  // ADR-0053: on through Northstar's built-in rule, since Paul saved none of his own for the kind.
  byDefault: z.boolean(),
});
const KindsView = z.object({
  prep_plan: KindState,
  follow_up_nudge: KindState,
  answer: KindState,
  recruiter_reply: KindState,
});

type Switches = Record<(typeof DEFAULT_ON_KINDS)[number], boolean>;

// Each other kind's switch. An answer is on when a rule of that kind is stored, whatever its name.
// A fixed-text kind (ADR-0053) is on while its pause switch is on: with a rule of Paul's, under his
// limit; with none, under the built-in rule and its limit.
function kindsView(rules: PolicyRule[], switches: Switches): z.infer<typeof KindsView> {
  const stateOf = (kind: AutoKind) => {
    const rule = rules.find((r) => r.kind === kind);
    if (!isDefaultOnKind(kind)) {
      return { on: rule !== undefined, maxPerDay: rule?.maxPerDay ?? null, byDefault: false };
    }
    if (!switches[kind]) return { on: false, maxPerDay: rule?.maxPerDay ?? null, byDefault: false };
    if (rule !== undefined)
      return { on: true, maxPerDay: rule.maxPerDay ?? null, byDefault: false };
    return { on: true, maxPerDay: BUILT_IN_KIND_RULES[kind].maxPerDay, byDefault: true };
  };
  return {
    prep_plan: stateOf("prep_plan"),
    follow_up_nudge: stateOf("follow_up_nudge"),
    answer: stateOf("answer"),
    recruiter_reply: stateOf("recruiter_reply"),
  };
}

async function readSwitches(ports: SendForMePorts): Promise<Switches> {
  const entries = await Promise.all(
    DEFAULT_ON_KINDS.map(
      async (kind) => [kind, await ports.switchOn(BUILT_IN_KIND_RULES[kind].pauseSwitch)] as const,
    ),
  );
  return Object.fromEntries(entries) as Switches;
}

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

  const readKinds = endpoint({
    method: "GET",
    path: "/settings/send-for-me/kinds",
    auth: "session",
    input: z.object({}),
    output: KindsView,
    handler: async () => {
      try {
        return { ok: true, body: kindsView(await ports.read(), await readSwitches(ports)) };
      } catch {
        return unavailable;
      }
    },
  });

  // One kind's switch. The Gate stores rules as a whole set, so this reads the set, replaces only
  // that kind's rule (or drops it for off) and saves the rest as it was: the application rule and
  // the other kind's rule never change here. A fixed-text kind (ADR-0053) also flips its pause
  // switch: off pauses it before the rule is dropped, on saves the rule before resuming it, so a
  // failure part way never leaves the kind on against Paul's choice.
  const saveKind = endpoint({
    method: "POST",
    path: "/settings/send-for-me/kinds",
    auth: "session",
    input: z.object({
      kind: z.enum(AUTO_KINDS),
      on: z.boolean(),
      maxPerDay: z.number().nullable(),
    }),
    output: KindsView,
    handler: async ({ kind, on, maxPerDay }) => {
      let current: PolicyRule[];
      try {
        current = await ports.read();
      } catch {
        return unavailable;
      }
      const kept = current.filter((r) => r.kind !== kind);
      const candidate = on
        ? [
            {
              name: KIND_RULE_NAMES[kind],
              kind,
              ...(maxPerDay === null ? {} : { maxPerDay }),
            },
          ]
        : [];
      // The Gate's own parser checks the whole set: fields named, never values.
      const parsed = parsePolicySet([...kept, ...candidate]);
      if (!parsed.ok) {
        // A set-wide refusal (two rules with one name) has no field: it names the rule. The app
        // only writes RULE_NAME and these fixed names, so a clash means a rule saved another way.
        const fields = parsed.error.fields.map((f) => f.replace(/^\d+\.?/, "") || "rule").join(",");
        return { ok: false, status: 400, error: `invalid:${fields}` };
      }
      try {
        const pause = isDefaultOnKind(kind) ? BUILT_IN_KIND_RULES[kind].pauseSwitch : null;
        if (pause !== null && !on) await ports.setSwitch(pause, false);
        await ports.save(parsed.value);
        if (pause !== null && on) await ports.setSwitch(pause, true);
        return { ok: true, body: kindsView(parsed.value, await readSwitches(ports)) };
      } catch {
        return unavailable;
      }
    },
  });

  return [read, save, preview, readKinds, saveKind];
}
