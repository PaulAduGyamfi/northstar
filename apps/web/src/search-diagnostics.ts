import { z } from "zod";

// Search diagnostics on the metrics page (NS-509, DX-003/004/005/013): the API's
// `GET /pipeline/diagnostics` and the plain words it is shown in. It is built from Paul's email
// history and tracker, step by step, so a weak step can be found: every rate shows its count, a
// thin one says "Too few yet", and an unknown code is left out, never shown raw.

const STEP_KEYS = [
  "applied>responded",
  "responded>screen",
  "screen>technical",
  "technical>onsite",
  "onsite>offer",
] as const;
type StepKey = (typeof STEP_KEYS)[number];
const STAGES = ["applied", "responded", "screen", "technical", "onsite", "offer"] as const;
type Stage = (typeof STAGES)[number];
const share = z.number().min(0).max(1);
const count = z.number().int().min(0);

// The basis is read loosely: an unknown kind is kept as an object and simply not worded.
const Basis = z.object({ kind: z.string() }).passthrough();

export const DiagnosticsBody = z.object({
  total: count,
  tooNew: count,
  tooNewDays: count,
  minSample: count,
  stages: z.record(z.string(), count),
  steps: z.array(
    z.object({
      key: z.string(),
      n: count,
      k: count,
      rate: share.nullable(),
      low: share.nullable(),
      high: share.nullable(),
      baseline: share,
      status: z.string(),
    }),
  ),
  leakiest: z.string().nullable(),
  latency: z.object({ lt24h: count, d1to7: count, gt7d: count, never: count }),
  fastShare: share.nullable(),
  knockout: z.boolean(),
  channels: z.array(z.object({ channel: z.string(), applications: count, responded: count })),
  hypotheses: z.array(z.object({ id: z.string(), status: z.string(), basis: Basis })),
  diagnosis: z.object({ kind: z.string() }).passthrough(),
});
export type DiagnosticsView = z.infer<typeof DiagnosticsBody>;

export const STAGE_NAMES: Record<Stage, string> = {
  applied: "Applied",
  responded: "Responded",
  screen: "Recruiter screen",
  technical: "Technical",
  onsite: "Onsite",
  offer: "Offer",
};
const isStepKey = (s: string): s is StepKey => (STEP_KEYS as readonly string[]).includes(s);

// "Applied to Responded", from a step's key.
export function stepName(key: string): string | null {
  if (!isStepKey(key)) return null;
  const [from, to] = key.split(">") as [Stage, Stage];
  return `${STAGE_NAMES[from]} to ${STAGE_NAMES[to]}`;
}

const pct = (x: number): string => `${Math.round(x * 100)}%`;

// Nothing to show until there is an application in the history.
export const DIAGNOSTICS_EMPTY =
  "Nothing to check yet. This part uses your past applications from your email and any tracker you added.";

export const tooNewLine = (d: DiagnosticsView): string | null =>
  d.tooNew === 0
    ? null
    : `${d.tooNew} recent ${d.tooNew === 1 ? "application is" : "applications are"} left out of the rates. Each one is under ${d.tooNewDays} days old and may still hear back.`;

// The six stages in order with their counts; a stage the API doesn't send reads 0.
export function stageRows(d: DiagnosticsView): { name: string; count: number }[] {
  return STAGES.map((s) => ({ name: STAGE_NAMES[s], count: d.stages[s] ?? 0 }));
}

// One step in words: "40% moved on (8 of 20, likely 22–61%). A rough guess is 10%."
// A thin one: "3 of 5 moved on. Too few yet (fewer than 20)."
export function stepLine(s: DiagnosticsView["steps"][number], minSample: number): string {
  if (s.rate === null || s.low === null || s.high === null) {
    return `${s.k} of ${s.n} moved on. Too few yet (fewer than ${minSample}).`;
  }
  return `${pct(s.rate)} moved on (${s.k} of ${s.n}, likely ${Math.round(s.low * 100)}–${pct(s.high)}). A rough guess is ${pct(s.baseline)}.`;
}

// Only a step whose whole likely range sits under the guess is called low (the funnel's rule).
export const stepFlag = (s: DiagnosticsView["steps"][number]): string | null =>
  s.status === "below" ? "Lower than the guess" : null;

export const STEPS_NOTE =
  "The guesses are rough starting points, not facts from a study. The range shows where the true rate likely is.";

export const LATENCY_ROWS: { key: keyof DiagnosticsView["latency"]; name: string }[] = [
  { key: "lt24h", name: "No within a day" },
  { key: "d1to7", name: "No in 1 to 7 days" },
  { key: "gt7d", name: "No after a week" },
  { key: "never", name: "Never heard back" },
];

// The note when 30% or more of timed rejections came within a day, with enough of them to say so.
export function knockoutLine(d: DiagnosticsView): string | null {
  if (!d.knockout || d.fastShare === null) return null;
  return `${pct(d.fastShare)} of the noes came within a day. That often means a screening question or a filter said no, not a person.`;
}

const CHANNEL_NAMES: Record<string, string> = {
  cold: "You applied on your own",
  referral: "Someone referred you",
  outreach: "You reached out first",
  recruiter_inbound: "A recruiter reached out",
};
export function channelRows(d: DiagnosticsView): { name: string; line: string; channel: string }[] {
  return d.channels.flatMap((c) => {
    const name = CHANNEL_NAMES[c.channel];
    if (!name) return [];
    const line =
      c.applications === 0
        ? "None yet"
        : `${c.responded} of ${c.applications} heard back${c.applications < d.minSample ? ", too few yet for a percentage" : ` (${pct(c.responded / c.applications)})`}`;
    return [{ name, line, channel: c.channel }];
  });
}

// Each idea about what's holding the search back (the hypothesis board), in Paul's words.
const IDEAS: Record<string, { title: string; next: string }> = {
  H1: {
    title: "Applying too late",
    next: "Apply within a day of a job going up, then compare who hears back.",
  },
  H2: {
    title: "The resume isn't read well by screening software",
    next: "Check that your resume reads cleanly and uses the job's own words.",
  },
  H3: {
    title: "Aiming at the wrong roles or level",
    next: "Compare who hears back by how well each job matched.",
  },
  H4: {
    title: "How you come across on first calls",
    next: "Practise your short pitch and check your pay ask against posted ranges.",
  },
  H5: {
    title: "The gap since your last job",
    next: "Add your recent work and projects, then compare who hears back.",
  },
  H6: {
    title: "Applying mostly on your own",
    next: "Spend part of each week on referrals and reaching out to people.",
  },
  H8: {
    title: "How interviews go",
    next: "Ask for feedback after technical rounds and practise the weak spots.",
  },
  H9: {
    title: "The job market",
    next: "Aim at companies where your background stands out.",
  },
  H10: {
    title: "Location, remote or work permit answers",
    next: "Check those answers on the jobs that said no within a day.",
  },
  H11: {
    title: "Dates or titles that don't match",
    next: "Check your past jobs in Account and fix any that differ.",
  },
};

export const STATUS_WORDS: Record<string, string> = {
  supported: "Looks likely",
  weakened: "Looks unlikely",
  untested: "Not tested yet",
};

const steps = (keys: unknown): string =>
  Array.isArray(keys)
    ? keys
        .map((k) => (typeof k === "string" ? stepName(k) : null))
        .filter((n): n is string => n !== null)
        .join(" and ")
    : "";
const num = (x: unknown): number | null => (typeof x === "number" ? x : null);

// What the data says about one idea, from its basis; null when the page can't word it.
export function evidenceLine(
  basis: { kind: string } & Record<string, unknown>,
  minSample: number,
): string | null {
  switch (basis.kind) {
    case "needs":
      return basis.data === "market"
        ? "Your own history can't settle this one."
        : "Northstar can't measure this from your history yet.";
    case "fast_rejections": {
      const fast = num(basis.fast);
      const timed = num(basis.timed);
      if (fast === null || timed === null) return null;
      return timed < minSample
        ? `${timed} timed noes so far. It needs ${minSample}.`
        : `${fast} of ${timed} noes came within a day.`;
    }
    case "cold": {
      const cold = num(basis.cold);
      const known = num(basis.known);
      if (cold === null || known === null) return null;
      return known < minSample
        ? `${known} applications say how you applied. It needs ${minSample}.`
        : `${cold} of ${known} applications were on your own.`;
    }
    case "steps": {
      const names = steps(basis.steps);
      if (names === "") return null;
      if (basis.verdict === "leakiest") return `${names}: the weakest step, under its guess.`;
      if (basis.verdict === "at_baseline") return `${names}: at or above its guess.`;
      return `${names}: not enough data, or not the weakest step.`;
    }
    case "facts": {
      const m = basis.mismatches;
      if (m === null) return "Your past jobs haven't been checked yet.";
      const n = num(m);
      if (n === null) return null;
      return n === 0
        ? "Your last check found nothing that differs."
        : `Your last check found ${n} ${n === 1 ? "thing that differs" : "things that differ"}.`;
    }
    default:
      return null;
  }
}

export type IdeaRow = {
  id: string;
  title: string;
  status: string;
  evidence: string;
  next: string | null;
};

// The board in words: an idea the page doesn't know, or can't word, is left out. A ruled-out idea
// has no next test.
export function ideaRows(d: DiagnosticsView): IdeaRow[] {
  return d.hypotheses.flatMap((h) => {
    const idea = IDEAS[h.id];
    const status = STATUS_WORDS[h.status];
    const evidence = evidenceLine(h.basis, d.minSample);
    if (!idea || !status || evidence === null) return [];
    return [
      {
        id: h.id,
        title: idea.title,
        status,
        evidence,
        next: h.status === "weakened" ? null : idea.next,
      },
    ];
  });
}

// The one top diagnosis: the most likely leak, why and what to test next.
export function diagnosisLine(d: DiagnosticsView): string {
  const dx = d.diagnosis;
  if (dx.kind === "hypothesis" && typeof dx.id === "string") {
    const row = ideaRows(d).find((r) => r.id === dx.id);
    if (row)
      return `Most likely leak: ${row.title.toLowerCase()}. Why: ${row.evidence} Next: ${row.next ?? ""}`.trim();
  }
  if (dx.kind === "step" && typeof dx.step === "string") {
    const name = stepName(dx.step);
    if (name) {
      return `Most likely leak: ${name.toLowerCase()}. The cause isn't clear yet. Next: fill the gaps the ideas below still need.`;
    }
  }
  return "Not enough data yet to name a leak.";
}
