import { createHash } from "node:crypto";
import type { FitBand, PreferenceValues, ScorableJob, ScoringProfile } from "@northstar/db";
import { type Match, matchRequirements, namesTerm, type Unmatched } from "./match.js";
import { type ModelMatch, quoteInAtom } from "./model-match.js";

// The Fit Score (NS-116, MAT-001…003). Plain functions, no model: the same job, preferences and
// resume always give the same score, and every number has its evidence.

export const COMPONENTS = ["title", "mustHave", "niceToHave", "preference"] as const;
export type Component = (typeof COMPONENTS)[number];

// How much each component counts (spec). Unknown components are left out of the mean.
export const WEIGHTS: Record<Component, number> = {
  title: 25,
  mustHave: 40,
  niceToHave: 10,
  preference: 25,
};

// Pay periods to a year: 12 months, 2,080 working hours (40 h × 52 weeks).
const PER_YEAR = { year: 1, month: 12, hour: 2080 } as const;

// Levels a title or seniority can name, by the word used. "Sr"/"Jr" are the usual abbreviations.
const LEVELS: Record<string, string> = {
  intern: "intern",
  junior: "junior",
  jr: "junior",
  mid: "mid",
  senior: "senior",
  sr: "senior",
  staff: "staff",
  principal: "principal",
  lead: "lead",
  director: "director",
  head: "head",
  vp: "vp",
};

// These words can matter in a full title, but alone they don't identify the role.
const STOP = new Set([
  "and",
  "the",
  "for",
  "with",
  "of",
  "engineer",
  "developer",
  "specialist",
  // Broad fields alone do not make two occupations the same role.
  "software",
  "data",
  "product",
  "technical",
  "systems",
]);
const OFF_TARGET_SCORE_CAP = 35;

// Platform engineering and backend engineering overlap in service and infrastructure work.
const BACKEND_PLATFORM_TITLE = /\b(?:backend|platform) (?:engineer|developer)\b/;

function normalizedTitle(title: string): string {
  return title
    .toLowerCase()
    .replace(/\b(back|front)[\s-]+end\b/g, "$1end")
    .replace(/\bfull[\s-]+stack\b/g, "fullstack")
    .replace(/\bengineering\b/g, "engineer")
    .replace(/\bsoftware developer\b/g, "software engineer");
}

export type TitleCheck = {
  status: "exact" | "partial" | "none" | "unknown";
  // The job names a level Paul's seniority list doesn't include (the title fit is halved).
  levelMismatch: boolean;
};
export type PayCheck = { status: "ok" | "below" | "unknown"; yearly: number | null };
export type PlaceCheck = { status: "ok" | "mismatch" | "unknown" };

export type Evidence = {
  matched: Match[];
  unmatched: Unmatched[];
  title: TitleCheck;
  pay: PayCheck;
  place: PlaceCheck;
  // The dealbreaker the job names (Paul's own words), or null.
  dealbreaker: string | null;
};

export type FitResult = {
  score: number;
  band: FitBand;
  // A fixed code: ok, dealbreaker, below_comp_floor, off_target_title, no_resume_match,
  // below_threshold:<component>, or no_evidence.
  reason: string;
  stretch: boolean;
  components: Record<Component, number | null>;
  evidence: Evidence;
};

const levelsIn = (text: string): Set<string> =>
  new Set(
    Object.entries(LEVELS)
      .filter(([word]) => namesTerm(text, word))
      .map(([, level]) => level),
  );

export function titleFit(job: ScorableJob, prefs: PreferenceValues): [number | null, TitleCheck] {
  const title = normalizedTitle(job.title ?? "");
  if (prefs.titles.length === 0 || title === "") {
    return [null, { status: "unknown", levelMismatch: false }];
  }
  const words = (s: string) =>
    s
      .split(/[^a-z0-9+#]+/)
      .filter((w) => w.length >= 3 && !STOP.has(w) && !Object.hasOwn(LEVELS, w));
  const titleWords = new Set(words(title));
  const targets = prefs.titles.map(normalizedTitle);
  const status = targets.some((t) => namesTerm(title, t))
    ? "exact"
    : targets.some(
          (t) =>
            words(t).some((w) => titleWords.has(w)) ||
            (BACKEND_PLATFORM_TITLE.test(t) && BACKEND_PLATFORM_TITLE.test(title)),
        )
      ? "partial"
      : "none";
  const base = { exact: 1, partial: 0.5, none: 0 }[status];
  // Halved when the job names a level and none of them is one Paul wants.
  const named = levelsIn(`${title} ${job.seniority ?? ""}`);
  const wanted = new Set(prefs.seniority.flatMap((s) => [...levelsIn(s)]));
  const levelMismatch = named.size > 0 && wanted.size > 0 && ![...named].some((l) => wanted.has(l));
  return [levelMismatch ? base / 2 : base, { status, levelMismatch }];
}

const coverage = (matched: Match[], unmatched: Unmatched[], kind: "must" | "nice") => {
  const hit = matched.filter((m) => m.kind === kind).length;
  const total = hit + unmatched.filter((u) => u.kind === kind).length;
  return total === 0 ? null : hit / total;
};

// The top of the posted range as yearly pay in Paul's currency, checked against his floor.
export function payCheck(job: ScorableJob, prefs: PreferenceValues): PayCheck {
  const top = job.salaryMax ?? job.salaryMin;
  const sameCurrency = job.salaryCurrency?.toUpperCase() === prefs.currency;
  if (top === null || job.salaryPeriod === null || !sameCurrency) {
    return { status: "unknown", yearly: null };
  }
  const yearly = top * PER_YEAR[job.salaryPeriod];
  if (prefs.compFloor === null) return { status: "unknown", yearly };
  return { status: yearly >= prefs.compFloor ? "ok" : "below", yearly };
}

export function placeCheck(job: ScorableJob, prefs: PreferenceValues): PlaceCheck {
  if (prefs.remote.length === 0 && prefs.locations.length === 0) return { status: "unknown" };
  if (job.remote !== null && prefs.remote.includes(job.remote)) return { status: "ok" };
  const location = job.location ?? "";
  if (prefs.locations.some((l) => namesTerm(location, l))) return { status: "ok" };
  if (job.remote === null && job.location === null) return { status: "unknown" };
  return { status: "mismatch" };
}

// The first dealbreaker the job names as a whole phrase anywhere in its text.
export function dealbreakerIn(job: ScorableJob, prefs: PreferenceValues): string | null {
  const text = [job.title, job.description, ...job.requirements, ...job.niceToHaves]
    .filter((s): s is string => s !== null)
    .join("\n");
  return prefs.dealbreakers.find((d) => namesTerm(text, d)) ?? null;
}

const mean = (xs: number[]) => (xs.length === 0 ? null : xs.reduce((a, b) => a + b, 0) / xs.length);

// Some boards supply only plain description text. Count bullets under an explicit requirements
// heading as job evidence, never a skill mentioned in company marketing copy elsewhere.
// A heading is a whole line, optionally led by one qualifier ("Minimum Qualifications:", NS-590).
const REQUIREMENTS_HEADING =
  /^(?:(minimum|basic|preferred|required)\s+)?(?:requirements|qualifications|what you bring|what we.re looking for):?$/i;
const MAX_BULLETS = 20;
// A requirement bullet and its words (NS-593). Lines are trimmed, so each ends in a non-space: the
// words start at the first non-space after the bullet's spaces. `\s+` and `\S` never overlap, so a
// crafted line (a bullet, thousands of spaces, a stray `\r`) fails in linear time; `(.+)` there
// tried every split of the spaces first (about 4 s at 100,000 characters). It reads exactly what
// the old `/^[-*•]\s+(.+)$/` read (a test holds the two equal). Exported only for that test.
export const REQUIREMENT_BULLET = /^[-*•]\s+(\S.*)$/;

// The bullets under requirements headings: `must` under any but a "preferred" heading, whose
// bullets are `nice` (they can't count as must-haves).
export function descriptionRequirements(description: string | null): {
  must: string[];
  nice: string[];
} {
  const found = { must: [] as string[], nice: [] as string[] };
  if (!description) return found;
  let into: "must" | "nice" | null = null;
  for (const raw of description.split(/\r?\n/)) {
    const line = raw.trim();
    const heading = REQUIREMENTS_HEADING.exec(line);
    if (heading) {
      into = heading[1]?.toLowerCase() === "preferred" ? "nice" : "must";
      continue;
    }
    if (into === null || line === "") continue;
    const bullet = REQUIREMENT_BULLET.exec(line);
    if (bullet?.[1]) {
      // The cap is per kind, so a long preferred list never crowds out the must-haves.
      if (found[into].length < MAX_BULLETS) found[into].push(bullet[1]);
      continue;
    }
    // Any other line ends this section: an intro sentence before its first bullet, or the next
    // section after its list. Only another requirements heading opens a new one, so a later
    // section's bullets are never read, and a later requirements list is never missed (NS-590).
    into = null;
  }
  // A preferred list is read only beside must-haves it read: alone it would stand in for a minimum
  // list the reader missed and score as if every must-have were met.
  return found.must.length > 0 ? found : { must: [], nice: [] };
}

// `assisted`: model matches that passed checkJobMatches (NS-138). Each moves its requirement
// from unmatched to matched; one for a requirement the rules already matched, or the job doesn't
// have, changes nothing. The rules always run first and stay the floor.
export function scoreJob(
  job: ScorableJob,
  prefs: PreferenceValues,
  profile: ScoringProfile,
  assisted: readonly ModelMatch[] = [],
): FitResult {
  // A description's lists count only when the board gave no structured requirements.
  const fromText =
    job.requirements.length > 0
      ? { must: job.requirements, nice: [] }
      : descriptionRequirements(job.description);
  const { matched, unmatched: ruleUnmatched } = matchRequirements(
    [
      ...fromText.must.map((text) => ({ text, kind: "must" as const })),
      ...[...job.niceToHaves, ...fromText.nice].map((text) => ({ text, kind: "nice" as const })),
    ],
    profile,
  );
  const unmatched: Unmatched[] = [];
  for (const u of ruleUnmatched) {
    // Re-checked here against this profile, whoever built the list: an unknown atom or a quote
    // that isn't in it leaves the requirement unmatched.
    const m = assisted.find(
      (a) =>
        a.requirement === u.requirement &&
        profile.atoms.some((atom) => atom.id === a.atomId && quoteInAtom(atom, a.quote)),
    );
    if (m) {
      matched.push({
        requirement: u.requirement,
        kind: u.kind,
        atomId: m.atomId,
        term: m.quote,
        by: "model",
        ...(m.stamp ? { stamp: m.stamp } : {}),
      });
    } else unmatched.push(u);
  }
  const [title, titleEvidence] = titleFit(job, prefs);
  const pay = payCheck(job, prefs);
  const place = placeCheck(job, prefs);
  const prefScores = [
    pay.status === "unknown" ? null : pay.status === "ok" ? 1 : 0,
    place.status === "unknown" ? null : place.status === "ok" ? 1 : 0,
  ].filter((x): x is number => x !== null);
  const components: Record<Component, number | null> = {
    title,
    mustHave: coverage(matched, unmatched, "must"),
    niceToHave: coverage(matched, unmatched, "nice"),
    preference: mean(prefScores),
  };
  const known = COMPONENTS.filter((c) => components[c] !== null);
  const weight = known.reduce((s, c) => s + WEIGHTS[c], 0);
  const weightedScore =
    known.length === 0
      ? 50
      : Math.round(
          (100 * known.reduce((s, c) => s + WEIGHTS[c] * (components[c] ?? 0), 0)) / weight,
        );
  // Pay, location and transferable skills still show in the breakdown, but can't make
  // a role outside the target titles look like a strong fit.
  const score =
    titleEvidence.status === "none"
      ? Math.min(weightedScore, OFF_TARGET_SCORE_CAP)
      : matched.length === 0 && known.length > 0
        ? Math.min(weightedScore, prefs.suggestAt)
        : weightedScore;
  const must = components.mustHave;
  const stretch = must !== null && must >= 0.5 && must < 0.75;
  const dealbreaker = dealbreakerIn(job, prefs);
  const evidence: Evidence = { matched, unmatched, title: titleEvidence, pay, place, dealbreaker };
  const [band, reason] = bandFor(
    score,
    components,
    known,
    prefs,
    dealbreaker,
    pay,
    titleEvidence.status,
    matched.length > 0,
  );
  return { score, band, reason, stretch, components, evidence };
}

function bandFor(
  score: number,
  components: Record<Component, number | null>,
  known: Component[],
  prefs: PreferenceValues,
  dealbreaker: string | null,
  pay: PayCheck,
  title: TitleCheck["status"],
  hasResumeMatch: boolean,
): [FitBand, string] {
  if (dealbreaker !== null) return ["skip", "dealbreaker"];
  if (pay.status === "below") return ["skip", "below_comp_floor"];
  if (title === "none") return ["skip", "off_target_title"];
  // Nothing to judge by: Paul should look rather than have it skipped.
  if (known.length === 0) return ["suggest", "no_evidence"];
  // A title and location alone cannot prove that Paul's resume fits the work.
  if (!hasResumeMatch) return ["suggest", "no_resume_match"];
  if (score >= prefs.queueAt) return ["queue", "ok"];
  if (score >= prefs.suggestAt) return ["suggest", "ok"];
  if (components.title === 0) return ["skip", "off_target_title"];
  // The weakest known component explains the skip (first in COMPONENTS order on a tie).
  const weakest = known.reduce((a, b) => ((components[b] ?? 0) < (components[a] ?? 0) ? b : a));
  return ["skip", `below_threshold:${weakest}`];
}

// A job edit or scoring revision gives a new key, so stored scores are refreshed on the next pass.
// v4 (NS-590): qualifier headings and preferred lists are read, so jobs scored before are rescored.
export function jobFingerprint(job: ScorableJob): string {
  const { id: _id, ...fields } = job;
  const ordered = Object.keys(fields)
    .sort()
    .map((k) => [k, fields[k as keyof typeof fields]]);
  return createHash("sha256")
    .update(JSON.stringify(["resume-evidence-v4", ordered]))
    .digest("hex");
}
