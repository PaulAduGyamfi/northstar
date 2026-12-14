import type { GrowthTrackView, StoredAiProject, UdemyCoursesRead } from "@northstar/db";
import { AI_PROJECT_STATUSES } from "@northstar/domain";
import { z } from "zod";
import { type AnyEndpoint, endpoint } from "./endpoint.js";

// Growth progress reflected in Career DNA (DNA-001, GRW-005, GRW-009): confirmed skills gained
// from courses, course progress, AI projects and completed milestones, behind Paul's session.
// Read-only; bin.ts wires the stored readers, tests fake them.

export type CareerDnaGrowthPorts = {
  courses: () => Promise<UdemyCoursesRead>;
  projects: () => Promise<StoredAiProject[]>;
  tracks: () => Promise<{ version: number; tracks: GrowthTrackView[] } | null>;
};

const MAX_MILESTONES = 12;

const Output = z.object({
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
      status: z.enum(AI_PROJECT_STATUSES),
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

export function careerDnaGrowthEndpoints(ports: CareerDnaGrowthPorts): AnyEndpoint[] {
  const read = endpoint({
    method: "GET",
    path: "/career-dna/growth",
    auth: "session",
    input: z.object({}),
    output: Output,
    handler: async () => {
      try {
        const [udemy, projects, trackSet] = await Promise.all([
          ports.courses(),
          ports.projects(),
          ports.tracks(),
        ]);

        const skills = udemy.skills
          .filter((s) => s.status === "added")
          .map((s) => ({
            id: s.id,
            name: s.name,
            courseTitle: s.courseTitle,
            sectionTitle: s.sectionTitle,
            addedAt: s.decidedAt ? s.decidedAt.toISOString() : null,
          }));
        const pendingSkillsCount = udemy.skills.filter((s) => s.status === "pending").length;

        const courses = udemy.courses.map((c) => ({
          id: c.id,
          title: c.title,
          percent: c.percent,
          completedSections: c.sections.filter(
            (s) =>
              s.completedAt !== null ||
              (s.totalLectures > 0 && s.completedLectures >= s.totalLectures),
          ).length,
          totalSections: c.sections.length,
        }));

        const projectList = projects.map((p) => ({
          id: p.id,
          title: p.title,
          status: p.status,
          percent: p.percent,
        }));

        const tracks = trackSet?.tracks ?? [];
        const milestones = tracks
          .flatMap((t) =>
            (t.milestones ?? [])
              .filter((m): m is { title: string; doneOn: string } => m.doneOn !== null)
              .map((m) => ({ trackName: t.name, title: m.title, doneOn: m.doneOn })),
          )
          .sort((a, b) => (a.doneOn < b.doneOn ? 1 : a.doneOn > b.doneOn ? -1 : 0))
          .slice(0, MAX_MILESTONES);

        return {
          ok: true,
          body: {
            skills,
            pendingSkillsCount,
            courses,
            projects: projectList,
            milestones,
            tracksActive: tracks.filter((t) => t.status === "active").length,
            tracksDone: tracks.filter((t) => t.status === "done").length,
          },
        };
      } catch {
        return { ok: false, status: 503, error: "unavailable" };
      }
    },
  });

  return [read];
}
