import type { CandidateId } from "@northstar/domain";
import { strongest, type Tier, weights } from "@northstar/evidence";
import { and, asc, desc, eq, gt, isNotNull, or } from "drizzle-orm";
import { growthAiProject } from "./ai-project-schema.js";
import type { Db } from "./db.js";
import { githubProjectEvidence, readGitHubProjects } from "./github-project-write.js";
import { growthMilestone, growthTrack, growthTrackSet } from "./growth-schema.js";
import { learningHistory } from "./learning-history.js";
import { growthCourse, growthCourseSection, growthLearnedSkill } from "./udemy-schema.js";
import { readWorkSamples } from "./work-samples.js";

// Read-only growth evidence for Career DNA and directions (DNA-001, DNA-004, GRW-005, GRW-009).
// Turns confirmed course skills, completed course sections, progressed AI projects, completed
// milestones and finished tracks into citeable atoms with their real row UUIDs.

export type GrowthEvidenceKind = "skill" | "course_section" | "project" | "milestone" | "track";

export type GrowthEvidenceAtom = {
  id: string;
  kind: GrowthEvidenceKind;
  what: string;
  how: string[];
  quote: string;
};

async function guarded<T>(name: string, fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch {
    throw new Error(`${name} failed`);
  }
}

export async function readGrowthEvidence(
  db: Db,
  candidateId: CandidateId,
): Promise<GrowthEvidenceAtom[]> {
  return (await readGrowthSources(db, candidateId)).atoms;
}

// Only the private rubric consumes this projection. A completed section is
// progress, never approval of the words in its title.
export async function readCareerGrowth(db: Db, candidateId: CandidateId) {
  const [{ atoms, github }, rows] = await Promise.all([
    readGrowthSources(db, candidateId),
    learningHistory(db, candidateId),
  ]);
  const shipped = new Map(
    github.flatMap((p) => {
      const proof = githubProjectEvidence(p);
      return proof ? [[p.projectId, proof.how] as const] : [];
    }),
  );
  const out: (GrowthEvidenceAtom & { evidenceTier: Tier })[] = [];
  for (const a of atoms) {
    if (a.kind === "course_section") continue;
    const languages = shipped.get(a.id);
    if (languages) {
      const text = languages.join(", ");
      out.push({ ...a, what: text, how: languages, quote: text, evidenceTier: "production" });
      continue;
    }
    const evidenceTier =
      a.kind === "project" ? "applied_project" : a.kind === "skill" ? "coursework" : "learning";
    out.push({ ...a, evidenceTier });
  }
  const byHash = new Map(rows.map((r) => [r.body.contentHash, r]));
  const grouped = new Map<string, string[]>();
  for (const s of strongest(
    rows.map((r) => r.body),
    candidateId,
    new Date().toISOString().slice(0, 10),
  )) {
    const list = grouped.get(s.contentHash) ?? [];
    list.push(s.skill);
    grouped.set(s.contentHash, list);
  }
  for (const [hash, how] of grouped) {
    const row = byHash.get(hash);
    if (row)
      out.push({
        id: row.id,
        kind: "skill",
        what: how.join(", "),
        how,
        quote: how.join(", "),
        evidenceTier: row.body.evidenceTier,
      });
  }
  // When two lines are identical the store keeps the first.
  return out.sort((a, b) => weights[b.evidenceTier] - weights[a.evidenceTier]);
}

// Keep the source rows beside their atoms for the private skills view. A title
// or a citation URL alone cannot tell us which skills belong to a project.
export async function readGrowthSources(db: Db, candidateId: CandidateId) {
  return guarded("growth.evidence_read", async () => {
    const [addedSkills, completedSections, projects, [latestSet], github, samples] =
      await Promise.all([
        db
          .select({
            id: growthLearnedSkill.id,
            name: growthLearnedSkill.name,
            sectionTitle: growthLearnedSkill.sectionTitle,
            courseTitle: growthCourse.title,
          })
          .from(growthLearnedSkill)
          .innerJoin(
            growthCourse,
            and(
              eq(growthCourse.id, growthLearnedSkill.courseId),
              eq(growthCourse.candidateId, candidateId),
            ),
          )
          .where(
            and(
              eq(growthLearnedSkill.candidateId, candidateId),
              eq(growthLearnedSkill.status, "added"),
            ),
          )
          .orderBy(asc(growthLearnedSkill.createdAt), asc(growthLearnedSkill.id)),
        db
          .select({
            id: growthCourseSection.id,
            sectionTitle: growthCourseSection.title,
            courseTitle: growthCourse.title,
          })
          .from(growthCourseSection)
          .innerJoin(
            growthCourse,
            and(
              eq(growthCourse.id, growthCourseSection.courseId),
              eq(growthCourse.candidateId, candidateId),
            ),
          )
          .where(
            and(
              eq(growthCourseSection.candidateId, candidateId),
              isNotNull(growthCourseSection.completedAt),
            ),
          )
          .orderBy(asc(growthCourseSection.courseId), asc(growthCourseSection.position)),
        db
          .select({
            id: growthAiProject.id,
            title: growthAiProject.title,
            notes: growthAiProject.notes,
          })
          .from(growthAiProject)
          .where(
            and(
              eq(growthAiProject.candidateId, candidateId),
              or(eq(growthAiProject.status, "done"), gt(growthAiProject.percent, 0)),
            ),
          )
          .orderBy(asc(growthAiProject.createdAt), asc(growthAiProject.id)),
        db
          .select({ id: growthTrackSet.id })
          .from(growthTrackSet)
          .where(eq(growthTrackSet.candidateId, candidateId))
          .orderBy(desc(growthTrackSet.version))
          .limit(1),
        readGitHubProjects(db, candidateId),
        readWorkSamples(db, candidateId),
      ]);

    const out: GrowthEvidenceAtom[] = [];
    const finishedSkills: string[] = [];

    for (const s of addedSkills) {
      out.push({
        id: s.id,
        kind: "skill",
        what: s.name,
        how: [s.name],
        quote: `${s.name} — ${s.sectionTitle} (${s.courseTitle})`,
      });
    }

    for (const sec of completedSections) {
      out.push({
        id: sec.id,
        kind: "course_section",
        what: `${sec.courseTitle}: ${sec.sectionTitle}`,
        how: [],
        quote: `${sec.sectionTitle} (${sec.courseTitle})`,
      });
    }

    // Use the user's own contribution, never a page title or inferred progress.
    // URLs stay in the user's evidence list, out of report text and skills.
    for (const { id, sample } of samples) {
      out.push({
        id,
        kind: "project",
        what: sample.title,
        how: sample.skills,
        quote: `Self-reported work — ${sample.title}. ${sample.contribution}`,
      });
    }

    const githubIds = new Set<string>();
    for (const project of github) {
      const evidence = githubProjectEvidence(project);
      if (evidence) {
        githubIds.add(project.projectId);
        const manual = projects.find((p) => p.id === project.projectId);
        out.push(
          manual
            ? {
                ...evidence,
                what: `${manual.title}; ${evidence.what}`,
                quote: `${manual.title}${manual.notes ? ` — ${manual.notes}` : ""}. ${evidence.quote}`,
              }
            : evidence,
        );
      }
    }
    for (const p of projects) {
      if (githubIds.has(p.id)) continue;
      out.push({
        id: p.id,
        kind: "project",
        what: p.title,
        how: [],
        quote: p.notes ? `${p.title} — ${p.notes}` : p.title,
      });
    }

    if (latestSet) {
      const [doneMilestones, doneTracks] = await Promise.all([
        db
          .select({
            id: growthMilestone.id,
            trackId: growthTrack.id,
            trackName: growthTrack.name,
            goal: growthTrack.goal,
            title: growthMilestone.title,
          })
          .from(growthMilestone)
          .innerJoin(
            growthTrack,
            and(
              eq(growthTrack.id, growthMilestone.trackId),
              eq(growthTrack.candidateId, candidateId),
            ),
          )
          .where(
            and(
              eq(growthMilestone.candidateId, candidateId),
              eq(growthTrack.setId, latestSet.id),
              isNotNull(growthMilestone.doneOn),
            ),
          )
          .orderBy(asc(growthTrack.position), asc(growthMilestone.position)),
        db
          .select({
            id: growthTrack.id,
            name: growthTrack.name,
            type: growthTrack.type,
            goal: growthTrack.goal,
            doneWhen: growthTrack.doneWhen,
          })
          .from(growthTrack)
          .where(
            and(
              eq(growthTrack.candidateId, candidateId),
              eq(growthTrack.setId, latestSet.id),
              eq(growthTrack.status, "done"),
            ),
          )
          .orderBy(asc(growthTrack.position)),
      ]);

      const tracksWithDoneMilestones = new Set<string>();
      for (const m of doneMilestones) {
        tracksWithDoneMilestones.add(m.trackId);
        out.push({
          id: m.id,
          kind: "milestone",
          what: `${m.trackName}: ${m.title}`,
          how: [],
          quote: [m.trackName, m.title, m.goal].filter(Boolean).join(" — "),
        });
      }

      for (const t of doneTracks) {
        if (t.type === "skill") finishedSkills.push(t.name);
        if (tracksWithDoneMilestones.has(t.id)) continue;
        out.push({
          id: t.id,
          kind: "track",
          what: t.name,
          how: t.type === "skill" ? [t.name] : [],
          quote: [t.name, t.goal, t.doneWhen].filter(Boolean).join(" — "),
        });
      }
    }

    return { atoms: out, projects, github, samples, finishedSkills };
  });
}
