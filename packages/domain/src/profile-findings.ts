import { z } from "zod";

// Profile scanners (NS-530, PRF-001…005): what a scan of the user's GitHub, LinkedIn and personal
// site found, as fixed codes. A finding names a gap, never the page's text: its subject is at most
// one short public name (a repo, a keyword or a field), so findings can be stored, counted and
// worded without keeping anything the user wrote.

export const PROFILE_SCAN_SOURCES = [
  "site",
  "github",
  "linkedin",
  "consistency",
  "keywords",
] as const;
export type ProfileScanSource = (typeof PROFILE_SCAN_SOURCES)[number];

// How a scan ended: `ok` when the scanner read its source, else the reader's refusal code. A fixed
// list, so a reader can never put a page's words or a message in an event or span. A new
// reader adds its codes here.
export const PROFILE_SCAN_OUTCOMES = [
  "ok",
  // The input wasn't a valid username, URL or file.
  "invalid",
  // The public GitHub client (NS-448): the account or repos aren't public, the hourly budget or
  // GitHub's own limit, GitHub unreachable, busy, or answering in an unexpected shape.
  "not_public",
  "rate_limit",
  "unavailable",
  "github_network",
  "github_busy",
  "github_response",
  // The personal site read (slice 6b): its terms or robots.txt keep it out, robots.txt couldn't be
  // read, the page isn't a 200, isn't HTML or ended on another site, or safeFetch refused it or it
  // didn't answer.
  "terms",
  "robots_disallow",
  "robots_unreadable",
  "http_error",
  "not_html",
  "off_domain",
  "fetch_refused",
  "unreachable",
  // The consistency check (slice 6c): no official record stored, or no profile with roles to
  // compare. Never "ok" with no findings, which would read as all clear.
  "no_record",
  "no_profiles",
  // The keyword check (slice 6d): no job in the queue band to take keywords from, or those jobs
  // name none of the fixed technologies.
  "no_jobs",
  "no_keywords",
] as const;
export type ProfileScanOutcome = (typeof PROFILE_SCAN_OUTCOMES)[number];

// Each code belongs to one source. A new code is added here, with its words where it is shown.
export const PROFILE_FINDING_CODES = {
  site: [
    "site_not_https",
    "site_no_title",
    "site_no_description",
    "site_no_open_graph",
    "site_no_og_image",
    "site_no_person_schema",
    "site_no_profile_links",
    "site_no_resume_link",
    "site_no_contact",
  ],
  github: [
    "github_no_profile_readme",
    "github_no_bio",
    "github_no_public_repos",
    "github_repo_no_description",
    "github_repo_no_license",
    "github_repo_no_topics",
    "github_repo_stale",
    "github_no_demo_links",
  ],
  linkedin: [
    "linkedin_no_headline",
    "linkedin_no_about",
    "linkedin_no_featured",
    "linkedin_few_skills",
  ],
  consistency: ["employer_mismatch", "title_mismatch", "date_mismatch"],
  keywords: ["missing_keyword"],
} as const satisfies Record<ProfileScanSource, readonly string[]>;

export type ProfileFindingCode = (typeof PROFILE_FINDING_CODES)[ProfileScanSource][number];

// Characters a subject may never hold: controls, formatting and bidi marks, line separators,
// surrogates, private-use and unassigned code points, and blanks that draw nothing (Hangul
// fillers, the braille blank, the combining grapheme joiner and variation selectors).
const HIDDEN =
  /[\p{Cc}\p{Cf}\p{Cs}\p{Co}\p{Cn}\u2028\u2029\u115F\u1160\u3164\uFFA0\u2800]|\u034F|[\uFE00-\uFE0F]|[\u{E0100}-\u{E01EF}]/u;
const HIDDEN_ALL = new RegExp(HIDDEN.source, "gu");

// A subject is a short public name: trimmed, none of those characters, at most 100 code points.
export const MAX_FINDING_SUBJECT = 100;
const Subject = z
  .string()
  .min(1)
  .refine((s) => Array.from(s).length <= MAX_FINDING_SUBJECT, "too long")
  .refine((s) => !HIDDEN.test(s), "plain text only")
  .refine((s) => s === s.trim() && !/\s{2,}|[^\S ]/.test(s), "trimmed, single spaces")
  .refine((s) => /[\p{L}\p{N}\p{P}\p{S}]/u.test(s), "something visible");

// The profiles a consistency or keyword finding can be about: which one disagrees with the
// official record, or lacks a keyword the target jobs ask for.
export const PROFILE_KINDS = ["resume", "linkedin", "site", "github"] as const;
export type ProfileKind = (typeof PROFILE_KINDS)[number];
const COMPARED: readonly ProfileScanSource[] = ["consistency", "keywords"];

// One finding: its source, a code of that source, an optional subject and, for a consistency or
// keyword finding only, the profile it is about (null for every other source, which is already
// one profile).
export const ProfileFinding = z
  .object({
    source: z.enum(PROFILE_SCAN_SOURCES),
    code: z.string(),
    subject: Subject.nullable(),
    profile: z.enum(PROFILE_KINDS).nullable(),
  })
  .strict()
  .refine((f) => (PROFILE_FINDING_CODES[f.source] as readonly string[]).includes(f.code), {
    message: "code is not one of its source's",
    path: ["code"],
  })
  .refine((f) => (f.profile !== null) === COMPARED.includes(f.source), {
    message: "a profile is named only on a consistency or keyword finding",
    path: ["profile"],
  });
export type ProfileFinding = {
  source: ProfileScanSource;
  code: ProfileFindingCode;
  subject: string | null;
  profile: ProfileKind | null;
};

// A subject cut to its allowed form: hidden characters dropped, spaces folded, trimmed, at most
// 100 code points (never half a surrogate pair). Null when nothing printable is left, so a
// hostile name can't become an empty or invisible subject.
export function findingSubject(raw: string): string | null {
  // A raw name is cut first, so a huge one costs no more than a short one to clean.
  const plain = raw
    .slice(0, MAX_FINDING_SUBJECT * 8)
    .replace(HIDDEN_ALL, " ")
    .replace(/\s+/g, " ")
    .trim();
  const cut = Array.from(plain).slice(0, MAX_FINDING_SUBJECT).join("").trim();
  return /[\p{L}\p{N}\p{P}\p{S}]/u.test(cut) ? cut : null;
}
