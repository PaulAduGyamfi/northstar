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
  { key: "lt24h", name: "Turned down within a day" },
  { key: "d1to7", name: "Turned down in 1 to 7 days" },
  { key: "gt7d", name: "Turned down after a week" },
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
    next: "Practice your short pitch and check your pay ask against posted ranges.",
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
    next: "Ask for feedback after technical rounds and practice the weak spots.",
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
    next: "Fix your past jobs in Account. The check itself doesn't run from the app yet.",
  },
};

export const STATUS_WORDS: Record<string, string> = {
  supported: "Looks likely",
  weakened: "Looks unlikely",
  untested: "Not tested yet",
};

const num = (x: unknown): number | null => (typeof x === "number" ? x : null);
const plural = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`;

// The step or steps an idea covers, as a short name: one step by its own name, two as "the
// interview steps" (H8), so the sentence stays short enough to read.
function stepsName(keys: unknown): string | null {
  if (!Array.isArray(keys)) return null;
  const names = keys.map((k) => (typeof k === "string" ? stepName(k) : null));
  if (names.length === 0 || names.some((n) => n === null)) return null;
  return names.length === 1 ? (names[0] ?? null) : "the interview steps";
}

// What the evidence needs from the rest of the answer.
type Context = Pick<DiagnosticsView, "minSample" | "leakiest">;

// What the data says about one idea, from its basis; null when the page can't word it.
export function evidenceLine(
  basis: { kind: string } & Record<string, unknown>,
  ctx: Context,
): string | null {
  const need = ctx.minSample;
  switch (basis.kind) {
    case "needs":
      return basis.data === "market"
        ? "Your own history can't settle this one."
        : "Northstar can't measure this from your history yet.";
    case "fast_rejections": {
      const fast = num(basis.fast);
      const timed = num(basis.timed);
      if (fast === null || timed === null) return null;
      return timed < need
        ? `${plural(timed, "turn-down has a date", "turn-downs have a date")} so far. Northstar needs ${need}.`
        : `${fast} of ${timed} turn-downs came within a day.`;
    }
    case "cold": {
      const cold = num(basis.cold);
      const known = num(basis.known);
      if (cold === null || known === null) return null;
      return known < need
        ? `${plural(known, "application says", "applications say")} how you applied. Northstar needs ${need}.`
        : `${cold} of ${known} applications were on your own.`;
    }
    case "steps": {
      const name = stepsName(basis.steps);
      if (name === null) return null;
      if (basis.verdict === "leakiest") {
        // Name the one step that is under its guess, from the answer itself.
        const weakest = ctx.leakiest ? stepName(ctx.leakiest) : null;
        return weakest ? `The weakest step, ${weakest}, is under its guess.` : null;
      }
      // "ok" in the funnel means the likely range reaches the guess, not that the rate does.
      if (basis.verdict === "at_baseline") return `Nothing in ${name} is clearly under its guess.`;
      return `Not enough data yet on ${name}, or it isn't the weakest step.`;
    }
    case "facts": {
      const m = basis.mismatches;
      if (m === null) return "Your past jobs haven't been checked against your resume yet.";
      const n = num(m);
      if (n === null) return null;
      return n === 0
        ? "The last check of your past jobs found nothing that differs."
        : `The last check of your past jobs found ${plural(n, "thing that differs", "things that differ")}.`;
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
  // A page in the app that helps with this idea, when there is one.
  link: { href: string; label: string } | null;
};

// Where to act on an idea in the app (H11: the record of your past jobs).
const LINKS: Record<string, IdeaRow["link"]> = {
  H11: { href: "/settings/facts", label: "Your past jobs" },
};

// The board in words: an idea the page doesn't know, or can't word, is left out. A ruled-out idea
// has no next test.
export function ideaRows(d: DiagnosticsView): IdeaRow[] {
  return d.hypotheses.flatMap((h) => {
    const idea = IDEAS[h.id];
    const status = STATUS_WORDS[h.status];
    const evidence = evidenceLine(h.basis, d);
    if (!idea || !status || evidence === null) return [];
    return [
      {
        id: h.id,
        title: idea.title,
        status,
        evidence,
        next: h.status === "weakened" ? null : idea.next,
        link: LINKS[h.id] ?? null,
      },
    ];
  });
}

const stepLeak = (step: string): string | null => {
  const name = stepName(step);
  return name
    ? `Most likely leak: ${name}. The cause isn't clear yet. Next: fill the gaps the ideas below still need.`
    : null;
};

// The one top diagnosis: the most likely leak, why and what to test next. An idea the page can't
// word falls back to the weakest step; with neither, no line at all, never a false "not enough".
export function diagnosisLine(d: DiagnosticsView): string | null {
  const dx = d.diagnosis;
  if (dx.kind === "hypothesis" && typeof dx.id === "string") {
    const row = ideaRows(d).find((r) => r.id === dx.id);
    if (row) {
      const next = row.next ? ` Next: ${row.next}` : "";
      return `Most likely leak: ${row.title.toLowerCase()}. ${row.evidence}${next}`;
    }
    return d.leakiest ? stepLeak(d.leakiest) : null;
  }
  if (dx.kind === "step" && typeof dx.step === "string") return stepLeak(dx.step);
  if (dx.kind === "none") return NO_LEAK_YET;
  return null;
}
export const NO_LEAK_YET = "Not enough data yet to name a leak.";
