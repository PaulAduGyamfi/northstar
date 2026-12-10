import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { extractRecruiterFacts, type RecruiterExtractResult } from "@northstar/inbox";
import type { LlmGateway } from "@northstar/llm";
import {
  applyPreference,
  gradeRecruiterMessage,
  PREFERENCE_DEFAULTS,
  type PreferenceValues,
} from "@northstar/sources";
import { z } from "zod";

// How often the recruiter grade agrees with Paul's own letters (NS-238 item 4, REC-001): within
// one letter on at least 85% of at least 50 real recruiter emails. His labels and the fixtures
// recorded from them stay in evals/recruiter-extract/private/ (gitignored): real mail never goes
// in the repo.

export const AGREEMENT_TARGET = 0.85;
export const AGREEMENT_MIN_LABELS = 50;

const LETTERS = ["A", "B", "C", "D", "F"] as const;
type Letter = (typeof LETTERS)[number];
// The learning code's scale (recruiter-learn.ts): there is no E, so D and F are neighbours.
const VALUE: Record<Letter, number> = { A: 4, B: 3, C: 2, D: 1, F: 0 };

// One line of Paul's labels: an id he chooses, the email as he saved it, and his own letter.
export const Label = z
  .object({
    // Plain characters only: ids are printed, so one can't carry an email's text or a control
    // character to the terminal.
    id: z
      .string()
      .min(1)
      .max(100)
      .regex(/^[A-Za-z0-9._-]+$/),
    email: z.string().min(1),
    label: z.enum(LETTERS),
  })
  .strict();
export type Label = z.infer<typeof Label>;

// One label's outcome: the grader's letter, or why the route couldn't read the email.
export type Graded = { id: string; paul: Letter } & (
  | { grader: Letter }
  | { grader: null; why: string }
);

export type Agreement = {
  total: number;
  exact: number;
  withinOne: number;
  // withinOne / total, 0 with no labels.
  rate: number;
  verdict: "met" | "below_target" | "too_few_labels";
};

// Counts exact and within-one matches. A label the grader couldn't grade counts against it, so a
// route that fails often can't look agreeable by leaving out the hard emails.
export function letterAgreement(graded: readonly Graded[]): Agreement {
  let exact = 0;
  let withinOne = 0;
  for (const g of graded) {
    if (g.grader === null) continue;
    const gap = Math.abs(VALUE[g.grader] - VALUE[g.paul]);
    if (gap === 0) exact += 1;
    if (gap <= 1) withinOne += 1;
  }
  const total = graded.length;
  const rate = total === 0 ? 0 : withinOne / total;
  const verdict =
    total < AGREEMENT_MIN_LABELS
      ? "too_few_labels"
      : rate >= AGREEMENT_TARGET
        ? "met"
        : "below_target";
  return { total, exact, withinOne, rate, verdict };
}

// Paul's preferences from a JSON object of field → text, each through `jobs prefs set`'s own check,
// so the grade uses exactly what the command would store. A problem names the field, never a value.
export function readPreferences(
  json: unknown,
): { ok: true; prefs: PreferenceValues } | { ok: false; problem: string } {
  if (typeof json !== "object" || json === null || Array.isArray(json)) {
    return { ok: false, problem: "preferences must be an object of field to text" };
  }
  let prefs = PREFERENCE_DEFAULTS;
  for (const [field, raw] of Object.entries(json)) {
    if (typeof raw !== "string") return { ok: false, problem: `preference ${field}: give text` };
    const next = applyPreference(prefs, field, raw);
    if (!next.ok) {
      return {
        ok: false,
        problem:
          next.error.kind === "UnknownField"
            ? `unknown preference: ${field}`
            : `preference ${field}: ${next.error.why}`,
      };
    }
    prefs = next.value;
  }
  return { ok: true, prefs };
}

// Paul's labels, one JSON object a line. A bad line stops the run by its number only: the line
// holds a real email, which is never printed.
export function readLabels(
  text: string,
): { ok: true; labels: Label[] } | { ok: false; problem: string } {
  const labels: Label[] = [];
  const ids = new Set<string>();
  const lines = text.split("\n");
  for (const [i, line] of lines.entries()) {
    if (line.trim() === "") continue;
    let parsed: unknown;
    try {
      parsed = JSON.parse(line);
    } catch {
      return { ok: false, problem: `labels line ${i + 1}: not JSON` };
    }
    const label = Label.safeParse(parsed);
    if (!label.success) {
      return { ok: false, problem: `labels line ${i + 1}: needs id, email and a letter A-F` };
    }
    // Ids are how the output names an email, so two alike would be ambiguous.
    if (ids.has(label.data.id)) return { ok: false, problem: `labels line ${i + 1}: id repeated` };
    ids.add(label.data.id);
    labels.push(label.data);
  }
  return { ok: true, labels };
}

// Grades each label as the mail loop does: the route's checked facts, then the grader's own letter
// (no learned weights: those are measured against this letter, NS-238 item 3).
export async function gradeLabels(
  labels: readonly Label[],
  prefs: PreferenceValues,
  extract: (email: string) => Promise<RecruiterExtractResult>,
): Promise<Graded[]> {
  const graded: Graded[] = [];
  for (const l of labels) {
    let result: RecruiterExtractResult;
    try {
      result = await extract(l.email);
    } catch (e) {
      // An API error or a missing fixture: the class only, which never holds the email.
      graded.push({ id: l.id, paul: l.label, grader: null, why: errorClass(e) });
      continue;
    }
    if (result.kind !== "extracted") {
      graded.push({
        id: l.id,
        paul: l.label,
        grader: null,
        why: result.kind === "off" ? "off" : result.reason,
      });
      continue;
    }
    const { grade } = gradeRecruiterMessage(result.facts, prefs, l.email);
    graded.push({ id: l.id, paul: l.label, grader: grade });
  }
  return graded;
}

const errorClass = (e: unknown) => (e instanceof Error ? e.name : "Error");

// Where Paul keeps them, inside the eval folder's gitignored private/.
export const agreementPaths = (root: string) => {
  const dir = join(root, "recruiter-extract", "private");
  return {
    labels: join(dir, "labels.jsonl"),
    preferences: join(dir, "preferences.json"),
    fixtures: join(dir, "fixtures"),
  };
};

// The whole run over a gateway the CLI built: reads the files, grades, prints ids and letters
// only, and answers the exit code.
export async function runAgreement(
  root: string,
  gateway: LlmGateway,
  print: (line: string) => void,
): Promise<number> {
  const paths = agreementPaths(root);
  for (const [what, path] of [
    ["labels", paths.labels],
    ["preferences", paths.preferences],
  ] as const) {
    if (!existsSync(path)) {
      print(`no ${what}: evals/recruiter-extract/private/${path.split("/").pop()}`);
      return 1;
    }
  }
  const labels = readLabels(readFileSync(paths.labels, "utf8"));
  if (!labels.ok) {
    print(labels.problem);
    return 1;
  }
  let prefsJson: unknown;
  try {
    prefsJson = JSON.parse(readFileSync(paths.preferences, "utf8"));
  } catch {
    print("preferences.json is not JSON");
    return 1;
  }
  const prefs = readPreferences(prefsJson);
  if (!prefs.ok) {
    print(prefs.problem);
    return 1;
  }

  const graded = await gradeLabels(labels.labels, prefs.prefs, (email) =>
    extractRecruiterFacts({ gateway, enabled: true }, email),
  );
  for (const g of graded) {
    print(
      g.grader === null
        ? `  ${g.id}: couldn't grade (${g.why}), you said ${g.paul}`
        : `  ${g.id}: graded ${g.grader}, you said ${g.paul}`,
    );
  }
  const a = letterAgreement(graded);
  const pct = Math.round(a.rate * 1000) / 10;
  print(
    `${a.total} labels, ${a.exact} exact, ${a.withinOne} within one letter (${pct}%): ${
      a.verdict === "met"
        ? "target met"
        : a.verdict === "too_few_labels"
          ? `too few labels (the target needs ${AGREEMENT_MIN_LABELS})`
          : `below the ${AGREEMENT_TARGET * 100}% target`
    }`,
  );
  return a.verdict === "met" ? 0 : 1;
}
