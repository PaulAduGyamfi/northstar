import type { ProfileExtract } from "./schema.js";
import type { ProvenanceFailure } from "./validate.js";

// Build a new candidate from the supported parts of a rejected extraction.
// The caller must validate the complete candidate again before writing it.
export function verifiedSubset(source: ProfileExtract, failures: readonly ProvenanceFailure[]) {
  const bad = {
    role: new Set<number>(),
    atom: new Set<number>(),
    education: new Set<number>(),
    skill: new Set<number>(),
    certification: new Set<number>(),
    link: new Set<number>(),
  };
  const ambiguousKeys = new Set<string>();
  const badQuotes = new Set<number>();
  for (const { item, index, problem } of failures) {
    bad[item].add(index);
    if (item === "role" && problem === "duplicate_role_key") {
      const role = source.roles[index];
      if (role) ambiguousKeys.add(role.key);
    }
    if (item === "atom" && problem === "quote_not_in_resume") badQuotes.add(index);
  }
  // Never keep the first employer for a duplicated key. A quote may still
  // be useful on its own, without attributing it to a guessed employer.
  const roles = source.roles.filter((role, i) => !bad.role.has(i) && !ambiguousKeys.has(role.key));
  const keys = new Set(roles.map((role) => role.key));
  let skippedDetails =
    source.roles.length -
    roles.length +
    bad.education.size +
    bad.skill.size +
    bad.certification.size +
    bad.link.size;
  const atoms: ProfileExtract["atoms"] = [];
  for (const [index, atom] of source.atoms.entries()) {
    const roleKey = atom.roleKey && keys.has(atom.roleKey) ? atom.roleKey : null;
    if (!bad.atom.has(index) && roleKey === atom.roleKey) {
      atoms.push(atom);
      continue;
    }
    skippedDetails++;
    if (badQuotes.has(index)) continue;
    // Keep only the source's own words. Discard all derived claims together,
    // including numbers, tools, dates and links. Do not splice adjacent lines.
    atoms.push({
      roleKey,
      what: atom.sourceQuote,
      sourceQuote: atom.sourceQuote,
      how: [],
      impact: null,
      scope: null,
      startMonth: null,
      endMonth: null,
      evidenceLink: null,
    });
  }
  const extract: ProfileExtract = {
    roles,
    atoms,
    education: source.education.filter((_, i) => !bad.education.has(i)),
    skills: source.skills.filter((_, i) => !bad.skill.has(i)),
    certifications: source.certifications.filter((_, i) => !bad.certification.has(i)),
    links: source.links.filter((_, i) => !bad.link.has(i)),
  };
  // A few isolated tags or links must never displace a real profile.
  if (!roles.length && !atoms.length && !extract.education.length && !extract.certifications.length)
    return null;
  return { extract, skippedDetails };
}
