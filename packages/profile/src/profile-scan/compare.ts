import {
  findingSubject,
  namesStackTerm,
  namesWhole,
  type ProfileFinding,
  type ProfileKind,
  STACK_TERMS,
} from "@northstar/domain";
import type { ClaimSource, Mismatch, MismatchField } from "../facts.js";

// Consistency and keywords (NS-530 slice 4, PRF-004, PRF-005): plain code, no model.
// - Consistency turns `checkEmploymentFacts`' mismatches (each profile's roles against the
//   official record, DX-011) into findings naming the profile and the employer.
// - Keywords compares each profile's text with the technologies the user's target jobs ask for
//   most, from the fixed STACK_TERMS list, so a keyword is always a known name, never a posting's
//   words.

const CODE: Record<MismatchField, ProfileFinding["code"]> = {
  employer: "employer_mismatch",
  title: "title_mismatch",
  start: "date_mismatch",
  end: "date_mismatch",
  current: "date_mismatch",
};

// The claim sources a profile scan covers; an application form's claims are checked elsewhere.
// A full record, so a new claim source can't be skipped without a decision here. GitHub states no
// employment, so it has no claims and never a consistency finding.
const SCANNED: Record<ClaimSource, ProfileKind | null> = {
  resume: "resume",
  linkedin: "linkedin",
  site: "site",
  application_form: null,
};

// One finding per profile, code and employer, however many fields of it disagree (two wrong
// titles at one employer are one title_mismatch: the fix is the same edit).
export function consistencyFindings(mismatches: readonly Mismatch[]): ProfileFinding[] {
  const findings: ProfileFinding[] = [];
  const seen = new Set<string>();
  for (const m of mismatches) {
    const profile = SCANNED[m.source];
    if (profile === null) continue;
    const code = CODE[m.field];
    const subject = findingSubject(m.employer);
    const key = `${profile}\u0000${code}\u0000${subject ?? ""}`;
    if (seen.has(key)) continue;
    seen.add(key);
    findings.push({ source: "consistency", code, subject, profile });
  }
  return findings;
}

// The keywords a profile is checked for: the most-asked technologies.
export const MAX_TARGET_KEYWORDS = 15;

// The STACK_TERMS the target jobs name, by how many jobs name each (then the list's order), at
// most MAX_TARGET_KEYWORDS. Each job is its requirement lines and description, as stored.
export function targetKeywords(jobs: readonly (readonly string[])[]): string[] {
  return STACK_TERMS.map((term, order) => ({
    term,
    order,
    jobs: jobs.filter((lines) => lines.some((line) => namesStackTerm(line, term))).length,
  }))
    .filter((k) => k.jobs > 0)
    .sort((a, b) => b.jobs - a.jobs || a.order - b.order)
    .slice(0, MAX_TARGET_KEYWORDS)
    .map((k) => k.term);
}

// One profile's words to search, kept in memory only:
// - `text`: the resume's lines, LinkedIn's headline and About, the site's visible text, GitHub's
//   bio and descriptions. An everyday-word term needs its capital here ("Go", not "go live").
// - `tags`: names the profile lists one per entry (LinkedIn's skills, GitHub's topics, which
//   GitHub keeps lowercase), matched without case since a tag is never an everyday sentence.
// Synonyms ("Postgres" for "PostgreSQL") count as different keywords for now.
export type ProfileText = { profile: ProfileKind; text: string; tags?: readonly string[] };

// True when the profile names the keyword, in its text or as one of its tags.
function names({ text, tags = [] }: ProfileText, keyword: string): boolean {
  return namesStackTerm(text, keyword) || tags.some((tag) => namesWhole(tag, keyword));
}

// The fixed names a keyword may be, so a caller can never put other words in a finding.
const KNOWN = new Set(STACK_TERMS);

// A missing_keyword finding for each keyword a profile's text never names. A keyword outside
// STACK_TERMS is dropped. A profile with no text at all is skipped: its own check already says
// what is missing.
export function keywordFindings(
  keywords: readonly string[],
  profiles: readonly ProfileText[],
): ProfileFinding[] {
  const findings: ProfileFinding[] = [];
  for (const p of profiles) {
    if (p.text.trim() === "" && (p.tags ?? []).every((tag) => tag.trim() === "")) continue;
    for (const keyword of keywords) {
      if (KNOWN.has(keyword) && !names(p, keyword)) {
        findings.push({
          source: "keywords",
          code: "missing_keyword",
          subject: keyword,
          profile: p.profile,
        });
      }
    }
  }
  return findings;
}
