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

// Each code belongs to one source. A new code is added here, with its words where it is shown.
export const PROFILE_FINDING_CODES = {
  site: [
    "site_not_https",
    "site_no_title",
    "site_no_description",
    "site_no_open_graph",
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

// A subject is a short public name: no line breaks or control characters, at most 100 characters.
export const MAX_FINDING_SUBJECT = 100;
const Subject = z
  .string()
  .min(1)
  .max(MAX_FINDING_SUBJECT)
  .refine((s) => !/[\p{Cc}\p{Cf}\u2028\u2029]/u.test(s), "plain text only");

// One finding: its source, a code of that source and an optional subject.
export const ProfileFinding = z
  .object({
    source: z.enum(PROFILE_SCAN_SOURCES),
    code: z.string(),
    subject: Subject.nullable(),
  })
  .strict()
  .refine((f) => (PROFILE_FINDING_CODES[f.source] as readonly string[]).includes(f.code), {
    message: "code is not one of its source's",
    path: ["code"],
  });
export type ProfileFinding = {
  source: ProfileScanSource;
  code: ProfileFindingCode;
  subject: string | null;
};

// A subject cut to its allowed form: trimmed, hidden characters dropped, at most 100 characters.
// Null when nothing printable is left, so a hostile name can't become an empty subject.
export function findingSubject(raw: string): string | null {
  const plain = raw
    .replace(/[\p{Cc}\p{Cf}\u2028\u2029]/gu, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, MAX_FINDING_SUBJECT)
    .trim();
  return plain === "" ? null : plain;
}
