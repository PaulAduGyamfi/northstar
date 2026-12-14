import type { ExtractedSkillInput, SyncUdemyCourseResult, UdemyCoursesRead } from "@northstar/db";
import { isSectionCompleted, UdemyCourseSnapshot } from "@northstar/domain";
import type { LlmGateway } from "@northstar/llm";
import { z } from "zod";
import { type AnyEndpoint, endpoint } from "./endpoint.js";
import { extractSectionSkills } from "./udemy-skills.js";

// Udemy course sync (extension-authenticated) and course/skill endpoints for the Grow page
// (session-authenticated).

// Cap model calls per single sync request so a first sync of a long course stays responsive;
// any remaining completed sections still receive deterministic rule-based skill extraction.
const MAX_MODEL_SECTIONS_PER_SYNC = 6;

export type UdemyPorts = {
  readExtractionState: (
    courseSlug: string,
  ) => Promise<{ courseId: string | null; extractedPositions: Set<number> }>;
  syncCourse: (input: {
    snapshot: UdemyCourseSnapshot;
    sectionSkills: ReadonlyMap<number, readonly ExtractedSkillInput[]>;
  }) => Promise<SyncUdemyCourseResult>;
  readCourses: () => Promise<UdemyCoursesRead>;
  decideSkill: (input: {
    skillId: string;
    decision: "add" | "dismiss";
  }) => Promise<
    { ok: true; status: "added" | "dismissed" } | { ok: false; error: { kind: "NotFound" } }
  >;
  // Best-effort Career DNA rebuild after course progress or skill confirmation (DNA-001/008).
  refreshCareerDna?: () => Promise<boolean>;
  llm?: LlmGateway;
};

const SyncOutput = z.object({
  synced: z.literal(true),
  trackKey: z.string(),
  percent: z.number().int().min(0).max(100),
  completedLectures: z.number().int().min(0),
  totalLectures: z.number().int().min(0),
  completedSections: z.number().int().min(0),
  totalSections: z.number().int().min(0),
  newSkills: z.number().int().min(0),
});

const CourseSectionView = z.object({
  position: z.number().int().min(0),
  title: z.string(),
  completedLectures: z.number().int().min(0),
  totalLectures: z.number().int().min(0),
  durationMinutes: z.number().int().min(0).nullable(),
  completedAt: z.string().nullable(),
});

const CourseView = z.object({
  id: z.string(),
  provider: z.literal("udemy"),
  courseSlug: z.string(),
  courseUrl: z.string(),
  title: z.string(),
  trackKey: z.string(),
  completedLectures: z.number().int().min(0),
  totalLectures: z.number().int().min(0),
  watchedMinutes: z.number().int().min(0).nullable(),
  totalMinutes: z.number().int().min(0).nullable(),
  percent: z.number().int().min(0).max(100),
  lastSyncedAt: z.string(),
  sections: z.array(CourseSectionView),
});

const LearnedSkillView = z.object({
  id: z.string(),
  courseId: z.string(),
  courseTitle: z.string(),
  sectionTitle: z.string(),
  name: z.string(),
  source: z.enum(["rules", "rules_model"]),
  status: z.enum(["pending", "added", "dismissed"]),
  createdAt: z.string(),
  decidedAt: z.string().nullable(),
});

const CoursesOutput = z.object({
  courses: z.array(CourseView),
  skills: z.array(LearnedSkillView),
});

const DecideSkillInput = z.object({
  skillId: z.uuid(),
  decision: z.enum(["add", "dismiss"]),
});

const DecideSkillOutput = z.object({
  status: z.enum(["added", "dismissed"]),
});

export function udemyEndpoints(ports: UdemyPorts): AnyEndpoint[] {
  const sync = endpoint({
    method: "POST",
    path: "/growth/udemy-sync",
    auth: "extension",
    maxBodyBytes: 128 * 1024,
    input: UdemyCourseSnapshot,
    output: SyncOutput,
    handler: async (snapshot) => {
      try {
        const state = await ports.readExtractionState(snapshot.courseSlug);
        const sectionSkills = new Map<number, ExtractedSkillInput[]>();
        let modelCalls = 0;

        for (let i = 0; i < snapshot.sections.length; i += 1) {
          const section = snapshot.sections[i];
          if (!section || !isSectionCompleted(section)) continue;
          if (state.extractedPositions.has(i)) continue;
          const useLlm = ports.llm && modelCalls < MAX_MODEL_SECTIONS_PER_SYNC;
          if (useLlm) modelCalls += 1;
          const extracted = await extractSectionSkills({
            courseTitle: snapshot.title,
            sectionTitle: section.title,
            lectureTitles: (section.lectures ?? []).map((l) => l.title),
            ...(useLlm ? { llm: ports.llm } : {}),
          });
          sectionSkills.set(i, extracted);
        }

        const result = await ports.syncCourse({ snapshot, sectionSkills });
        if (ports.refreshCareerDna && (result.completedSections > 0 || result.percent > 0)) {
          await ports.refreshCareerDna().catch(() => false);
        }
        return {
          ok: true,
          body: {
            synced: true as const,
            trackKey: result.trackKey,
            percent: result.percent,
            completedLectures: result.completedLectures,
            totalLectures: result.totalLectures,
            completedSections: result.completedSections,
            totalSections: result.totalSections,
            newSkills: result.newSkills,
          },
        };
      } catch {
        return { ok: false, status: 503, error: "unavailable" };
      }
    },
  });

  const courses = endpoint({
    method: "GET",
    path: "/growth/courses",
    auth: "session",
    input: z.object({}),
    output: CoursesOutput,
    handler: async () => {
      try {
        const data = await ports.readCourses();
        return {
          ok: true,
          body: {
            courses: data.courses.map((c) => ({
              ...c,
              lastSyncedAt: c.lastSyncedAt.toISOString(),
              sections: c.sections.map((s) => ({
                ...s,
                completedAt: s.completedAt ? s.completedAt.toISOString() : null,
              })),
            })),
            skills: data.skills.map((s) => ({
              ...s,
              createdAt: s.createdAt.toISOString(),
              decidedAt: s.decidedAt ? s.decidedAt.toISOString() : null,
            })),
          },
        };
      } catch {
        return { ok: false, status: 503, error: "unavailable" };
      }
    },
  });

  const decide = endpoint({
    method: "POST",
    path: "/growth/skills/decide",
    auth: "session",
    input: DecideSkillInput,
    output: DecideSkillOutput,
    handler: async ({ skillId, decision }) => {
      try {
        const r = await ports.decideSkill({ skillId, decision });
        if (!r.ok) return { ok: false, status: 404, error: "not_found" };
        if (ports.refreshCareerDna) {
          await ports.refreshCareerDna().catch(() => false);
        }
        return { ok: true, body: { status: r.status } };
      } catch {
        return { ok: false, status: 503, error: "unavailable" };
      }
    },
  });

  return [sync, courses, decide];
}
