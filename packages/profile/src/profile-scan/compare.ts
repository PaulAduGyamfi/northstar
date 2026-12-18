import {
  findingSubject,
  namesStackTerm,
  type ProfileFinding,
  type ProfileKind,
  STACK_TERMS,
} from "@northstar/domain";
import type { Mismatch, MismatchField } from "../facts.js";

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
const SCANNED: Partial<Record<Mismatch["source"], ProfileKind>> = {
  resume: "resume",
  linkedin: "linkedin",
  site: "site",
};

// One finding per profile, code and employer, however many fields of it disagree.
export function consistencyFindings(mismatches: readonly Mismatch[]): ProfileFinding[] {
  const findings: ProfileFinding[] = [];
  const seen = new Set<string>();
  for (const m of mismatches) {
    const profile = SCANNED[m.source];
    if (profile === undefined) continue;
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

// One profile's text to search: the resume's lines, LinkedIn's headline, About and skills, the
// site's visible text, GitHub's bio, descriptions and topics. Kept in memory only.
export type ProfileText = { profile: ProfileKind; text: string };

// A missing_keyword finding for each keyword a profile's text never names. A profile with no
// text at all is skipped: its own check already says what is missing.
export function keywordFindings(
  keywords: readonly string[],
  profiles: readonly ProfileText[],
): ProfileFinding[] {
  const findings: ProfileFinding[] = [];
  for (const { profile, text } of profiles) {
    if (text.trim() === "") continue;
    for (const keyword of keywords) {
      if (!namesStackTerm(text, keyword)) {
        findings.push({ source: "keywords", code: "missing_keyword", subject: keyword, profile });
      }
    }
  }
  return findings;
}
