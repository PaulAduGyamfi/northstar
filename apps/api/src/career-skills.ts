import {
  type Db,
  readGrowthSources,
  readScoringProfile,
  readSourceAtoms,
  readSourceSkills,
  readStories,
  readThesisProfile,
  type ScoringProfile,
  type SourceAtom,
  type StoryView,
} from "@northstar/db";
import { type CandidateId, detectSkills, skillName } from "@northstar/domain";
import { z } from "zod";
import { type AnyEndpoint, endpoint } from "./endpoint.js";

const Source = z.enum([
  "resume",
  "github",
  "sample",
  "linkedin",
  "site",
  "story",
  "course",
  "project",
  "track",
]);
type Origin = z.infer<typeof Source>;
const Skill = z.object({ name: z.string().min(1).max(80), sources: z.array(Source) });
type Evidence = {
  base: ScoringProfile | null;
  resume: { skills: string[]; atoms: { id: string; quote: string }[] } | null;
  linkedin: { skills: string[]; atoms: SourceAtom[] };
  site: { skills: string[]; atoms: SourceAtom[] };
  stories: Pick<StoryView, "action">[];
  growth: Awaited<ReturnType<typeof readGrowthSources>>;
};

// Build from current sources on demand so replacing a document or retiring a
// sample also removes its skills. Only the owner's session can see the list.
export async function readCareerSkills(db: Db, id: CandidateId) {
  const imported = async (kind: "linkedin" | "site") => {
    const [skills, atoms] = await Promise.all([
      readSourceSkills(db, id, kind),
      readSourceAtoms(db, id, kind),
    ]);
    return { skills, atoms };
  };
  const [base, resume, linkedin, site, stories, growth] = await Promise.all([
    readScoringProfile(db, id),
    readThesisProfile(db, id),
    imported("linkedin"),
    imported("site"),
    readStories(db, id),
    readGrowthSources(db, id),
  ]);
  return careerSkills({ base, resume, linkedin, site, stories, growth });
}

// Only match a direction against an actual cited item. A stand-alone skill
// list or story can populate the inventory without creating an experience atom.
export function careerSkills({ base, resume, linkedin, site, stories, growth }: Evidence) {
  const entries = new Map<string, { name: string; sources: Set<Origin> }>();
  const atoms = new Map<string, ScoringProfile["atoms"][number]>();
  for (const item of [...(base?.atoms ?? []), ...growth.atoms]) {
    atoms.set(item.id, { id: item.id, what: item.what, how: [...item.how] });
  }
  // Match imported lines by extracted skills only. Their raw text can include
  // URLs and negative statements that the normal resume matcher would accept.
  for (const item of [...linkedin.atoms, ...site.atoms]) {
    atoms.set(item.id, { id: item.id, what: "", how: [] });
  }
  function add(source: Origin, names: readonly string[], id?: string) {
    const atom = id ? atoms.get(id) : undefined;
    for (const raw of names) {
      if (raw.length > 80 || /[\p{Cc}\p{Cf}@]|:\/\//u.test(raw)) continue;
      const name = skillName(raw);
      if (!name) continue;
      const key = name.toLowerCase();
      const entry = entries.get(key) ?? { name, sources: new Set<Origin>() };
      entry.sources.add(source);
      entries.set(key, entry);
      if (atom && !atom.how.includes(name)) atom.how.push(name);
    }
  }
  add("resume", resume?.skills ?? []);
  for (const a of base?.atoms ?? []) add("resume", a.how, a.id);
  for (const a of resume?.atoms ?? []) add("resume", detectSkills(a.quote), a.id);
  for (const [source, doc] of [
    ["linkedin", linkedin],
    ["site", site],
  ] as const) {
    add(source, doc.skills);
    for (const a of doc.atoms) add(source, [...a.how, ...detectSkills(a.quote)], a.id);
  }
  for (const story of stories) add("story", detectSkills(story.action));
  for (const p of growth.github) {
    if (p.fork || p.attribution !== "matched" || !p.username) continue;
    const skills = p.commits.flatMap((c) => [...c.languages, ...(c.tools ?? [])]);
    if (skills.length && !atoms.has(p.projectId))
      atoms.set(p.projectId, { id: p.projectId, what: "", how: [] });
    add("github", skills, p.projectId);
  }
  // Work sample tags are the user's saved choices. A document's unselected
  // suggestions and the project URL, title and repository mix stay out.
  for (const { id, sample } of growth.samples) add("sample", sample.skills, id);
  for (const project of growth.projects)
    if (project.notes) add("project", detectSkills(project.notes), project.id);
  for (const a of growth.atoms) {
    if (a.kind === "skill") add("course", a.how, a.id);
    if (a.kind === "track") add("track", a.how, a.id);
  }
  add("track", growth.finishedSkills);
  const skills = Array.from(entries.values(), ({ name, sources }) => ({
    name,
    sources: [...sources],
  })).sort((a, b) => b.sources.length - a.sources.length || a.name.localeCompare(b.name, "en"));
  return { skills, profile: base ? { ...base, atoms: [...atoms.values()] } : null };
}

// The page fetches both the inventory and the role directions in parallel.
// Share only concurrent reads for the same owner. Never cache completed results.
export function concurrentSkillReads(
  read: (id: CandidateId) => ReturnType<typeof readCareerSkills>,
) {
  const pending = new Map<CandidateId, ReturnType<typeof readCareerSkills>>();
  return (id: CandidateId) => {
    const started = pending.get(id);
    if (started) return started;
    const request = read(id).finally(() => pending.delete(id));
    pending.set(id, request);
    return request;
  };
}

export function careerSkillEndpoints(
  read: () => ReturnType<typeof readCareerSkills>,
): AnyEndpoint[] {
  return [
    endpoint({
      method: "GET",
      path: "/career-dna/skills",
      auth: "session",
      input: z.object({}),
      output: z.object({ skills: z.array(Skill) }),
      handler: async () => {
        try {
          return { ok: true, body: { skills: (await read()).skills } };
        } catch {
          return { ok: false, status: 503, error: "unavailable" };
        }
      },
    }),
  ];
}
