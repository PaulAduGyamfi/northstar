import { z } from "zod";

// The Profile Grade page (NS-554, GRD-001/002): the API's `GET /profile/grade` and the words for
// it. The grade is the API's plain code over Northstar's last checks; this file only words it.
// Every code is worded here, and an unknown one is left out, never shown raw.

const SOURCES = ["site", "github", "linkedin", "consistency", "keywords"] as const;
const DIMENSIONS = [
  "discoverability",
  "credibility",
  "consistency",
  "freshness",
  "alignment",
] as const;
const PROFILES = ["resume", "linkedin", "site", "github"] as const;
type Profile = (typeof PROFILES)[number];

const FindingFix = z.object({
  kind: z.literal("finding"),
  source: z.enum(SOURCES),
  code: z.string(),
  dimension: z.enum(DIMENSIONS),
  impact: z.number(),
  count: z.number(),
  subjects: z.array(z.string()),
  profiles: z.array(z.enum(PROFILES)),
});
const CheckFix = z.object({
  kind: z.literal("check"),
  source: z.enum(SOURCES),
  outcome: z.string().nullable(),
  impact: z.number(),
});
export type GradeFixView = z.infer<typeof FindingFix> | z.infer<typeof CheckFix>;

export const GradeBody = z.object({
  score: z.number(),
  letter: z.enum(["A", "B", "C", "D", "F"]),
  dimensions: z.array(
    z.object({ dimension: z.enum(DIMENSIONS), weight: z.number(), points: z.number() }),
  ),
  fixes: z.array(z.discriminatedUnion("kind", [FindingFix, CheckFix])),
});
export type GradeView = z.infer<typeof GradeBody>;

// Each part of the grade, in words a recruiter would use.
export const DIMENSION_WORDS: Record<(typeof DIMENSIONS)[number], string> = {
  discoverability: "Easy to find",
  credibility: "Proof of your work",
  consistency: "Same story everywhere",
  freshness: "Kept up to date",
  alignment: "Fits the jobs you want",
};

const PROFILE_WORDS: Record<Profile, string> = {
  resume: "your resume",
  linkedin: "LinkedIn",
  site: "your website",
  github: "GitHub",
};

// "a", "a and b", "a, b and c".
export function listWords(items: readonly string[]): string {
  if (items.length <= 1) return items[0] ?? "";
  return `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`;
}

// "on your resume and LinkedIn", or nothing when no profile is named.
const onProfiles = (profiles: readonly Profile[]) =>
  profiles.length ? ` on ${listWords(profiles.map((p) => PROFILE_WORDS[p]))}` : "";

// The projects a repo-level fix names: "ledger-tools", or "3 projects: a, b and c".
const projects = (count: number, subjects: readonly string[]) =>
  count === 1 && subjects.length === 1
    ? (subjects[0] as string)
    : `${count} projects${subjects.length ? `: ${listWords(subjects)}` : ""}`;

type Finding = z.infer<typeof FindingFix>;

// What to do for each finding, as one plain sentence.
const FINDING_WORDS: Record<string, (f: Finding) => string> = {
  site_not_https: () => "Make your website use a secure https address.",
  site_no_title: () => "Give your website's home page a title.",
  site_no_description: () => "Add a short summary to your website's home page.",
  site_no_open_graph: () => "Add a link preview, so shared links show your name and a picture.",
  site_no_person_schema: () => "Add a short hidden note that tells search sites who you are.",
  site_no_profile_links: () => "Link your GitHub and LinkedIn from your website.",
  site_no_contact: () => "Add a way to contact you on your website.",
  site_no_resume_link: () => "Link your resume from your website.",
  github_no_bio: () => "Add a short bio to your GitHub profile.",
  github_no_profile_readme: () => "Add a profile README to your GitHub page.",
  github_no_public_repos: () => "Share at least one project in public on GitHub.",
  github_repo_no_description: (f) => `Add a description to ${projects(f.count, f.subjects)}.`,
  github_repo_no_license: (f) => `Add a license to ${projects(f.count, f.subjects)}.`,
  github_repo_no_topics: (f) => `Add topics to ${projects(f.count, f.subjects)}.`,
  github_repo_stale: (f) => `Update or archive ${projects(f.count, f.subjects)}.`,
  github_no_demo_links: () => "Add a live demo link to one of your projects.",
  linkedin_no_headline: () => "Write a headline for your LinkedIn profile.",
  linkedin_no_about: () => "Fill in the About part of your LinkedIn profile.",
  linkedin_no_featured: () => "Show your best work in the Featured part of your LinkedIn profile.",
  linkedin_few_skills: () => "List more skills on your LinkedIn profile.",
  employer_mismatch: (f) =>
    `Make the company names${onProfiles(f.profiles)} match your past jobs${f.subjects.length ? `: ${listWords(f.subjects)}` : ""}.`,
  title_mismatch: (f) => `Make your job titles${onProfiles(f.profiles)} match your past jobs.`,
  date_mismatch: (f) => `Make your job dates${onProfiles(f.profiles)} match your past jobs.`,
  missing_keyword: (f) =>
    `Mention ${listWords(f.subjects) || "the skills jobs ask for"}${onProfiles(f.profiles)}. Jobs you match ask for ${f.count === 1 ? "it" : "them"}.`,
};

type Check = z.infer<typeof CheckFix>;

// What to do for a check that hasn't run, or whose last run didn't finish.
function checkWords(fix: Check): string {
  switch (fix.source) {
    case "github":
      if (fix.outcome === "not_public")
        return "Make your GitHub projects public, then check again.";
      if (fix.outcome === "rate_limit")
        return "GitHub asked Northstar to wait. Check again in an hour.";
      return fix.outcome ? "Check your GitHub profile again." : "Check your GitHub profile.";
    case "site":
      if (fix.outcome === "terms" || fix.outcome === "robots_disallow")
        return "Your website asks not to be read. Allow it, then check again.";
      return fix.outcome ? "Check your website again." : "Check your website.";
    case "linkedin":
      if (fix.outcome === "invalid") return "Upload your LinkedIn data file again.";
      return "Check your LinkedIn page. Use the extension, or upload your data file.";
    case "consistency":
      if (fix.outcome === "no_record") return "Add your past jobs, then check your profiles agree.";
      if (fix.outcome === "no_profiles") return "Add your resume, then check your profiles agree.";
      return "Check that your profiles agree with your past jobs.";
    case "keywords":
      if (fix.outcome === "no_jobs") return "Northstar needs some strong job matches first.";
      if (fix.outcome === "no_keywords") return "Check your profiles again once more jobs match.";
      return "Check your profiles against the jobs you match.";
  }
}

// One fix as a sentence, or null for a code this page doesn't know (left out, never shown raw).
export function fixWords(fix: GradeFixView): string | null {
  if (fix.kind === "check") return checkWords(fix);
  return FINDING_WORDS[fix.code]?.(fix) ?? null;
}

// What a fix is worth: a finding's points are sure; a check may turn up gaps of its own.
export function impactWords(fix: GradeFixView): string {
  return fix.kind === "check" ? `Up to +${fix.impact}` : `+${fix.impact}`;
}

// The headline: "72 out of 100, a C".
export function scoreLine(grade: GradeView): string {
  return `${grade.score} out of 100, ${grade.letter === "A" || grade.letter === "F" ? "an" : "a"} ${grade.letter}`;
}

// Every code the page can word, for its test.
export const WORDED_CODES = Object.keys(FINDING_WORDS);
