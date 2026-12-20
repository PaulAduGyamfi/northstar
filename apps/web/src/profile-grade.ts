import { z } from "zod";
import { calendarDay } from "./day-words";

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

// The projects a repo-level fix names: "ledger-tools", "1 project", "3 projects: a, b and c",
// or, when the grade kept only some of the names, "12 projects, including a, b and c".
export function projects(count: number, subjects: readonly string[]): string {
  if (subjects.length === 0) return count === 1 ? "1 project" : `${count} projects`;
  if (count === 1) return subjects[0] as string;
  const names = listWords(subjects);
  return count > subjects.length
    ? `${count} projects, including ${names}`
    : `${count} projects: ${names}`;
}

// The grade names at most this many subjects (the domain's MAX_FIX_SUBJECTS): a full list may
// be cut short.
const MAX_NAMED = 10;

// "at Acme and Initech", or nothing when no employer is named.
const atEmployers = (subjects: readonly string[]) =>
  subjects.length ? ` at ${listWords(subjects)}` : "";

type Finding = z.infer<typeof FindingFix>;

// What to do for each finding, as one plain sentence.
const FINDING_WORDS: Record<string, (f: Finding) => string> = {
  site_not_https: () => "Make your website use a secure https address.",
  site_no_title: () => "Give your website's home page a title.",
  site_no_description: () => "Add the short summary that search sites show for your website.",
  site_no_open_graph: () =>
    "Add a link preview title and summary, so shared links show who you are.",
  site_no_og_image: () =>
    "Add a link preview image, so shared links show a picture of you or your work.",
  site_no_person_schema: () => "Add a short hidden note that tells search sites who you are.",
  site_no_profile_links: () =>
    "Add your GitHub and LinkedIn links to the hidden note that tells search sites who you are.",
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
  title_mismatch: (f) =>
    `Make your job titles${atEmployers(f.subjects)}${onProfiles(f.profiles)} match your past jobs.`,
  date_mismatch: (f) =>
    `Make your job dates${atEmployers(f.subjects)}${onProfiles(f.profiles)} match your past jobs.`,
  // `count` counts a keyword once per profile, so the words go by the keywords named.
  missing_keyword: (f) =>
    f.subjects.length === 0
      ? `Mention the skills jobs ask for${onProfiles(f.profiles)}.`
      : `Mention ${f.subjects.length >= MAX_NAMED ? "skills such as " : ""}${listWords(f.subjects)}${onProfiles(f.profiles)}. Jobs you match ask for ${f.subjects.length === 1 ? "it" : "them"}.`,
};

type Check = z.infer<typeof CheckFix>;

// What to do for a check that hasn't run, or whose last run didn't finish.
function checkWords(fix: Check): string {
  switch (fix.source) {
    case "github":
      // GitHub found no such account, or keeps it hidden.
      if (fix.outcome === "not_public")
        return "Northstar couldn't find that GitHub name. Check the spelling, then check again.";
      // GitHub's own limit or Northstar's hourly one: an hour is enough for either.
      if (fix.outcome === "rate_limit")
        return "Wait an hour, then check your GitHub profile again.";
      return fix.outcome ? "Check your GitHub profile again." : "Check your GitHub profile.";
    case "site":
      if (fix.outcome === "terms" || fix.outcome === "robots_disallow")
        return "Your website asks not to be read. Allow it, then check again.";
      if (fix.outcome === "invalid")
        return "Northstar couldn't use that website address. Check it, then try again.";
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
  const points = `+${fix.impact} ${fix.impact === 1 ? "point" : "points"}`;
  return fix.kind === "check" ? `Up to ${points}` : points;
}

// The headline: "72 out of 100, a C".
export function scoreLine(grade: GradeView): string {
  return `${grade.score} out of 100, ${grade.letter === "A" || grade.letter === "F" ? "an" : "a"} ${grade.letter}`;
}

// Every code the page can word, for its test.
export const WORDED_CODES = Object.keys(FINDING_WORDS);

// --- The checks (slice 3): each source's newest scan and the answer to running one.

export type CheckSource = (typeof SOURCES)[number];

// The API's `GET /profile/scans`: each source's newest scan. Only what this page shows is read.
export const ScansBody = z.object({
  scans: z.array(
    z.object({
      source: z.enum(SOURCES),
      outcome: z.string(),
      scannedAt: z.string(),
      findings: z.array(z.unknown()),
    }),
  ),
});
export type ScanView = z.infer<typeof ScansBody>["scans"][number];

// A check can take a while (GitHub's pages, a website's own answer), so its form waits longer
// than the usual 15 s before saying it may have gone through.
export const CHECK_TIMEOUT_MS = 60_000;

// The most of each LinkedIn data file the page sends: a copy of MAX_LINKEDIN_CSV_CHARS in
// apps/api/src/profile-scan.ts, held equal by profile-grade-parity.test.ts.
export const MAX_LINKEDIN_FILE_CHARS = 256 * 1024;
// A character takes at most 3 bytes, so a file bigger than this is surely over the limit and is
// refused before it is read.
export const MAX_LINKEDIN_FILE_BYTES = 3 * MAX_LINKEDIN_FILE_CHARS;

// What the LinkedIn check sends, from the two files' text (null when not chosen), or what to fix
// first. Skills.csv is left out entirely when it wasn't chosen, as the API's optional field wants.
export function linkedinBody(
  profile: string | null,
  skills: string | null,
): { body: { profile: string; skills?: string } } | { problem: string } {
  if (profile === null) return { problem: "Choose the Profile.csv file first." };
  if (profile.length > MAX_LINKEDIN_FILE_CHARS) return { problem: "Profile.csv is too big." };
  if (skills === null) return { body: { profile } };
  if (skills.length > MAX_LINKEDIN_FILE_CHARS) return { problem: "Skills.csv is too big." };
  return { body: { profile, skills } };
}

const gaps = (n: number) => (n === 1 ? "1 thing to fix" : `${n} things to fix`);

// The last time a check ran, in words: never a raw date.
export function lastCheckLine(scan: ScanView | undefined): string {
  if (!scan) return "Not checked yet.";
  const day = calendarDay(scan.scannedAt);
  if (scan.outcome !== "ok") return `Last tried ${day}, but it didn't finish.`;
  return scan.findings.length === 0
    ? `Last checked ${day}. Nothing to fix.`
    : `Last checked ${day}. Found ${gaps(scan.findings.length)}.`;
}

// The answer to running a check, worded from its status and outcome only.
export function checkResultWords(status: number, body: unknown): string {
  if (status === 401) return "You've been signed out. Sign in again, then try again.";
  if (status === 400) return "Northstar couldn't use what you entered. Check it, then try again.";
  if (status === 413) return "That file is too big. Use the one from your LinkedIn data.";
  if (status === 503) return "Northstar couldn't save the check. Try again in a minute.";
  const answer = z.object({ outcome: z.string(), findings: z.array(z.unknown()) }).safeParse(body);
  if (status !== 200 || !answer.success)
    return "Northstar couldn't do this right now. Try again in a minute.";
  if (answer.data.outcome !== "ok")
    return "This check didn't finish. Your grade says what to do next.";
  return answer.data.findings.length === 0
    ? "Checked. Nothing to fix here."
    : `Checked. Northstar found ${gaps(answer.data.findings.length)}.`;
}
