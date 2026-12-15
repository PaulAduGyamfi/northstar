import { z } from "zod";

// Growth progress reflected on the Career DNA page (DNA-001, GRW-005, GRW-009).

export const CareerDnaGrowthBody = z.object({
  skills: z.array(
    z.object({
      id: z.string(),
      name: z.string(),
      courseTitle: z.string(),
      sectionTitle: z.string(),
      addedAt: z.string().nullable(),
    }),
  ),
  pendingSkillsCount: z.number().int().min(0),
  courses: z.array(
    z.object({
      id: z.string(),
      title: z.string(),
      percent: z.number().int().min(0).max(100),
      completedSections: z.number().int().min(0),
      totalSections: z.number().int().min(0),
    }),
  ),
  projects: z.array(
    z.object({
      id: z.string(),
      title: z.string(),
      status: z.enum(["active", "paused", "done"]),
      percent: z.number().int().min(0).max(100),
    }),
  ),
  milestones: z.array(
    z.object({
      trackName: z.string(),
      title: z.string(),
      doneOn: z.string(),
    }),
  ),
  tracksActive: z.number().int().min(0),
  tracksDone: z.number().int().min(0),
});

export type CareerDnaGrowth = z.infer<typeof CareerDnaGrowthBody>;

export const GROW_EMPTY_LINE =
  "Courses, skills, and projects you finish in your growth plan show up here and count toward your Career DNA.";

export function hasGrowthData(data: CareerDnaGrowth): boolean {
  return (
    data.skills.length > 0 ||
    data.pendingSkillsCount > 0 ||
    data.courses.length > 0 ||
    data.projects.length > 0 ||
    data.milestones.length > 0
  );
}

export function growthSummaryLine(data: CareerDnaGrowth): string {
  const parts: string[] = [];
  if (data.skills.length > 0) {
    parts.push(`${data.skills.length} ${data.skills.length === 1 ? "skill" : "skills"} gained`);
  }
  if (data.courses.length > 0) {
    parts.push(`${data.courses.length} ${data.courses.length === 1 ? "course" : "courses"}`);
  }
  if (data.projects.length > 0) {
    parts.push(`${data.projects.length} ${data.projects.length === 1 ? "project" : "projects"}`);
  }
  if (data.milestones.length > 0) {
    parts.push(
      `${data.milestones.length} ${data.milestones.length === 1 ? "milestone" : "milestones"} done`,
    );
  }
  if (parts.length === 0 && data.pendingSkillsCount > 0) {
    return `${data.pendingSkillsCount} ${data.pendingSkillsCount === 1 ? "skill" : "skills"} ready to add.`;
  }
  if (parts.length === 0) return GROW_EMPTY_LINE;
  return `${parts.join(" · ")}.`;
}
