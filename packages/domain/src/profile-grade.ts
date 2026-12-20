import {
  PROFILE_FINDING_CODES,
  PROFILE_KINDS,
  PROFILE_SCAN_OUTCOMES,
  PROFILE_SCAN_SOURCES,
  type ProfileFindingCode,
  type ProfileKind,
  type ProfileScanOutcome,
  type ProfileScanSource,
} from "./profile-findings.js";

// The Profile Grade (NS-554, GRD-001/002): plain code over each source's newest scan, never a
// model. Every point lost belongs to exactly one fix, so the fixes' impacts always add up to
// what the grade is missing from 100.

export const GRADE_DIMENSIONS = [
  "discoverability",
  "credibility",
  "consistency",
  "freshness",
  "alignment",
] as const;
export type GradeDimension = (typeof GRADE_DIMENSIONS)[number];

// The visible weighting: each dimension's share of 100.
export const GRADE_WEIGHTS: Record<GradeDimension, number> = {
  discoverability: 25,
  credibility: 25,
  consistency: 20,
  freshness: 10,
  alignment: 20,
};

// What one finding costs: points in one dimension for each finding of the code, at most `cap`
// for the code (a repo or keyword list can't take more than its share). In each dimension the
// caps add up to exactly its weight, so no dimension goes below 0 and nothing is scaled.
type Cost = { dimension: GradeDimension; each: number; cap: number };
const once = (dimension: GradeDimension, points: number): Cost => ({
  dimension,
  each: points,
  cap: points,
});

export const FINDING_COSTS: Record<ProfileFindingCode, Cost> = {
  // Discoverability: 25.
  site_not_https: once("discoverability", 2),
  site_no_title: once("discoverability", 2),
  site_no_description: once("discoverability", 2),
  // A link preview's text and its image (NS-594) share the 2 points it was worth alone.
  site_no_open_graph: once("discoverability", 1),
  site_no_og_image: once("discoverability", 1),
  site_no_person_schema: once("discoverability", 2),
  site_no_profile_links: once("discoverability", 2),
  site_no_contact: once("discoverability", 2),
  github_no_bio: once("discoverability", 2),
  github_no_profile_readme: once("discoverability", 2),
  github_repo_no_topics: { dimension: "discoverability", each: 1, cap: 2 },
  linkedin_no_headline: once("discoverability", 3),
  linkedin_few_skills: once("discoverability", 2),
  // Credibility: 25.
  github_no_public_repos: once("credibility", 6),
  github_repo_no_description: { dimension: "credibility", each: 1, cap: 3 },
  github_repo_no_license: { dimension: "credibility", each: 1, cap: 2 },
  github_no_demo_links: once("credibility", 4),
  linkedin_no_about: once("credibility", 4),
  linkedin_no_featured: once("credibility", 4),
  site_no_resume_link: once("credibility", 2),
  // Consistency with the official record: 20.
  employer_mismatch: { dimension: "consistency", each: 4, cap: 8 },
  title_mismatch: { dimension: "consistency", each: 3, cap: 6 },
  date_mismatch: { dimension: "consistency", each: 2, cap: 6 },
  // Freshness: 10.
  github_repo_stale: { dimension: "freshness", each: 2, cap: 10 },
  // Target-role alignment: 20.
  missing_keyword: { dimension: "alignment", each: 2, cap: 20 },
};

// A finding that rules others out: with no public repos, no repo can lack a description, a
// license or topics, or be stale. Its fix also takes every point those could cost, so an empty
// account never grades above one whose public work needs polish.
const RULES_OUT: Partial<Record<ProfileFindingCode, readonly ProfileFindingCode[]>> = {
  github_no_public_repos: [
    "github_repo_no_description",
    "github_repo_no_license",
    "github_repo_no_topics",
    "github_repo_stale",
  ],
  // A page with no link preview text can't be judged on its image (NS-594), so adding the text
  // and image together is one fix worth both points: no preview never grades above a half-done one.
  site_no_open_graph: ["site_no_og_image"],
};

// What the grade reads: a source's newest scan, as `readLatestProfileScans` gives it.
export type GradeScan = {
  source: ProfileScanSource;
  outcome: string;
  findings: readonly { code: string; subject: string | null; profile: ProfileKind | null }[];
};

// One fix (GRD-002). A finding fix names its code, how many findings and their subjects (repo
// names, keywords, employers) and profiles; a check fix is a source with no good scan, which
// costs every point its codes could. `impact` is the points the fix wins back.
export type GradeFix =
  | {
      kind: "finding";
      source: ProfileScanSource;
      code: ProfileFindingCode;
      dimension: GradeDimension;
      impact: number;
      count: number;
      subjects: string[];
      profiles: ProfileKind[];
    }
  | {
      kind: "check";
      source: ProfileScanSource;
      // The newest scan's refusal code, or null when the check never ran (or its stored outcome
      // isn't on the fixed list, which is never passed on).
      outcome: ProfileScanOutcome | null;
      impact: number;
    };

export type ProfileGrade = {
  score: number;
  letter: "A" | "B" | "C" | "D" | "F";
  dimensions: { dimension: GradeDimension; weight: number; points: number }[];
  fixes: GradeFix[];
};

// A fix lists at most this many subjects: enough to act on, short enough to read.
export const MAX_FIX_SUBJECTS = 10;

export function gradeLetter(score: number): ProfileGrade["letter"] {
  if (score >= 90) return "A";
  if (score >= 80) return "B";
  if (score >= 70) return "C";
  if (score >= 60) return "D";
  return "F";
}

export function gradeProfile(scans: readonly GradeScan[]): ProfileGrade {
  const lost: Record<GradeDimension, number> = {
    discoverability: 0,
    credibility: 0,
    consistency: 0,
    freshness: 0,
    alignment: 0,
  };
  const fixes: GradeFix[] = [];
  for (const source of PROFILE_SCAN_SOURCES) {
    const scan = scans.find((s) => s.source === source);
    const codes = PROFILE_FINDING_CODES[source] as readonly ProfileFindingCode[];
    if (scan?.outcome !== "ok") {
      // Unchecked: every point its codes could cost, as one fix.
      let impact = 0;
      for (const code of codes) {
        const cost = FINDING_COSTS[code];
        lost[cost.dimension] += cost.cap;
        impact += cost.cap;
      }
      const outcome = (PROFILE_SCAN_OUTCOMES as readonly string[]).includes(scan?.outcome ?? "")
        ? (scan?.outcome as ProfileScanOutcome)
        : null;
      fixes.push({ kind: "check", source, outcome, impact });
      continue;
    }
    const present = new Set(scan.findings.map((f) => f.code));
    const ruledOut = new Set(codes.flatMap((c) => (present.has(c) ? (RULES_OUT[c] ?? []) : [])));
    for (const code of codes) {
      // Only this source's own codes count; anything else in the row is left out, not guessed.
      const found = scan.findings.filter((f) => f.code === code);
      // A code another finding rules out is already charged in full by that finding's fix.
      if (found.length === 0 || ruledOut.has(code)) continue;
      const cost = FINDING_COSTS[code];
      let impact = Math.min(cost.cap, cost.each * found.length);
      lost[cost.dimension] += impact;
      for (const other of RULES_OUT[code] ?? []) {
        const ruled = FINDING_COSTS[other];
        lost[ruled.dimension] += ruled.cap;
        impact += ruled.cap;
      }
      const subjects = [...new Set(found.flatMap((f) => (f.subject ? [f.subject] : [])))];
      const profiles = PROFILE_KINDS.filter((k) => found.some((f) => f.profile === k));
      fixes.push({
        kind: "finding",
        source,
        code,
        dimension: cost.dimension,
        impact,
        count: found.length,
        subjects: subjects.slice(0, MAX_FIX_SUBJECTS),
        profiles,
      });
    }
  }
  const dimensions = GRADE_DIMENSIONS.map((dimension) => ({
    dimension,
    weight: GRADE_WEIGHTS[dimension],
    points: GRADE_WEIGHTS[dimension] - lost[dimension],
  }));
  const score = dimensions.reduce((sum, d) => sum + d.points, 0);
  // Largest first; ties keep the fixed source-and-code order above, so the list is stable.
  const ordered = fixes
    .map((fix, at) => ({ fix, at }))
    .sort((a, b) => b.fix.impact - a.fix.impact || a.at - b.at)
    .map(({ fix }) => fix);
  return { score, letter: gradeLetter(score), dimensions, fixes: ordered };
}
