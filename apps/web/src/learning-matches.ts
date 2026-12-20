export type JobGap = { id: string; title: string; company: string; missing: string[] };
type Skill = { skill: string; tier: string };
const key = (term: string) => term.normalize("NFKC").trim().toLowerCase().replace(/\s+/g, " ");
export function learningMatches(jobs: JobGap[], proof: Skill[]) {
  const byName = new Map(proof.map((s) => [key(s.skill), s]));
  return jobs.flatMap((j) => {
    const skills = [...new Set(j.missing.map(key))].flatMap((name) => byName.get(name) ?? []);
    return skills.length ? [{ ...j, skills }] : [];
  });
}
