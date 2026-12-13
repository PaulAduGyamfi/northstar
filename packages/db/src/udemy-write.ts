import {
  type CandidateId,
  courseTrackKey,
  isSectionCompleted,
  normalizeSkillName,
  type UdemyCourseSnapshot,
  udemyCompletion,
} from "@northstar/domain";
import { and, asc, desc, eq, gte, inArray, isNotNull, isNull } from "drizzle-orm";
import type { Db } from "./db.js";
import {
  type GrowthTrackInput,
  readGrowthKeysEverUsed,
  readGrowthTracks,
  recordCheckIn,
  setGrowthTracks,
} from "./growth-write.js";
import { profileSource, skill } from "./profile-schema.js";
import { appendEvent, inSpan } from "./resilience-event.js";
import { growthCourse, growthCourseSection, growthLearnedSkill } from "./udemy-schema.js";

// Syncs Udemy course snapshots into growth_course / growth_course_section / growth_learned_skill,
// keeps the matching growth_track and milestones up to date, logs check-ins as lectures advance,
// and lets Paul confirm or dismiss unlocked skills (GRW-001, GRW-002, GRW-005, GRW-009).
// Events and spans carry ids, counts and percentages only: never course titles or skill names.

export type ExtractedSkillInput = {
  name: string;
  source: "rules" | "rules_model";
};

export type SyncUdemyCourseInput = {
  candidateId: CandidateId;
  snapshot: UdemyCourseSnapshot;
  // Skills extracted per section position (0-based) for completed sections.
  sectionSkills: ReadonlyMap<number, readonly ExtractedSkillInput[]>;
  now?: Date;
};

export type SyncUdemyCourseResult = {
  courseId: string;
  trackKey: string;
  percent: number;
  completedLectures: number;
  totalLectures: number;
  completedSections: number;
  totalSections: number;
  newSkills: number;
};

export type StoredCourseSection = {
  position: number;
  title: string;
  completedLectures: number;
  totalLectures: number;
  durationMinutes: number | null;
  completedAt: Date | null;
};

export type StoredCourse = {
  id: string;
  provider: "udemy";
  courseSlug: string;
  courseUrl: string;
  title: string;
  trackKey: string;
  completedLectures: number;
  totalLectures: number;
  watchedMinutes: number | null;
  totalMinutes: number | null;
  percent: number;
  lastSyncedAt: Date;
  sections: StoredCourseSection[];
};

export type LearnedSkillStatus = "pending" | "added" | "dismissed";

export type StoredLearnedSkill = {
  id: string;
  courseId: string;
  courseTitle: string;
  sectionTitle: string;
  name: string;
  source: "rules" | "rules_model";
  status: LearnedSkillStatus;
  createdAt: Date;
  decidedAt: Date | null;
};

export type UdemyCoursesRead = {
  courses: StoredCourse[];
  skills: StoredLearnedSkill[];
};

// A fresh error with no cause so query parameters (course titles, skill names) never leak.
async function guarded<T>(name: string, fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch {
    throw new Error(`${name} failed`);
  }
}

const cleanText = (raw: string, maxLen: number): string =>
  raw.replace(/\s+/g, " ").trim().slice(0, maxLen).trim();

function deriveMinutes(snapshot: UdemyCourseSnapshot): {
  watchedMinutes: number | null;
  totalMinutes: number | null;
} {
  let sectionTotal = 0;
  let sectionWatched = 0;
  let anyDuration = false;
  for (const s of snapshot.sections) {
    if (s.durationMinutes != null && s.durationMinutes > 0) {
      anyDuration = true;
      sectionTotal += s.durationMinutes;
      if (s.totalLectures > 0) {
        sectionWatched += (s.durationMinutes * s.completedLectures) / s.totalLectures;
      }
    }
  }
  const totalMinutes = snapshot.totalMinutes ?? (anyDuration ? sectionTotal : null);
  const watchedMinutes =
    snapshot.watchedMinutes ?? (anyDuration ? Math.round(sectionWatched) : null);
  return {
    watchedMinutes:
      watchedMinutes !== null && totalMinutes !== null
        ? Math.min(watchedMinutes, totalMinutes)
        : watchedMinutes,
    totalMinutes,
  };
}

// Which section positions of a course already had skills extracted, so the API only asks the
// model about newly completed sections.
export async function readCourseExtractionState(
  db: Db,
  candidateId: CandidateId,
  courseSlug: string,
): Promise<{ courseId: string | null; extractedPositions: Set<number> }> {
  return guarded("growth.udemy_read_state", async () => {
    const [course] = await db
      .select({ id: growthCourse.id })
      .from(growthCourse)
      .where(
        and(
          eq(growthCourse.candidateId, candidateId),
          eq(growthCourse.provider, "udemy"),
          eq(growthCourse.courseSlug, courseSlug),
        ),
      )
      .limit(1);
    if (!course) return { courseId: null, extractedPositions: new Set<number>() };
    const rows = await db
      .select({ position: growthCourseSection.position })
      .from(growthCourseSection)
      .where(
        and(
          eq(growthCourseSection.candidateId, candidateId),
          eq(growthCourseSection.courseId, course.id),
          isNotNull(growthCourseSection.skillsExtractedAt),
        ),
      );
    return {
      courseId: course.id,
      extractedPositions: new Set(rows.map((r) => r.position)),
    };
  });
}

function findMatchingTrackKey(
  tracks: readonly GrowthTrackInput[],
  slug: string,
  title: string,
): string | null {
  const lowerTitle = title.trim().toLowerCase();
  for (const t of tracks) {
    if (t.key === slug) return t.key;
  }
  for (const t of tracks) {
    if (t.type !== "course" && t.type !== "cert") continue;
    const lowerName = t.name.trim().toLowerCase();
    if (lowerName === lowerTitle) return t.key;
    if (
      lowerName.length >= 6 &&
      lowerTitle.length >= 6 &&
      (lowerTitle.includes(lowerName) || lowerName.includes(lowerTitle))
    ) {
      return t.key;
    }
  }
  return null;
}

export async function syncUdemyCourse(
  db: Db,
  input: SyncUdemyCourseInput,
): Promise<SyncUdemyCourseResult> {
  const now = input.now ?? new Date();
  const today = now.toISOString().slice(0, 10);
  const { snapshot, candidateId } = input;
  const { completedLectures, totalLectures, percent } = udemyCompletion(snapshot);
  const { watchedMinutes, totalMinutes } = deriveMinutes(snapshot);
  const completedSections = snapshot.sections.filter(isSectionCompleted).length;
  const totalSections = snapshot.sections.length;

  // Read existing course and sections before updating tracks so milestone completion dates carry over.
  const [existingCourse] = await guarded("growth.udemy_read_course", () =>
    db
      .select()
      .from(growthCourse)
      .where(
        and(
          eq(growthCourse.candidateId, candidateId),
          eq(growthCourse.provider, "udemy"),
          eq(growthCourse.courseSlug, snapshot.courseSlug),
        ),
      )
      .limit(1),
  );

  const existingSections = existingCourse
    ? await guarded("growth.udemy_read_sections", () =>
        db
          .select()
          .from(growthCourseSection)
          .where(
            and(
              eq(growthCourseSection.candidateId, candidateId),
              eq(growthCourseSection.courseId, existingCourse.id),
            ),
          ),
      )
    : [];
  const sectionByPos = new Map(existingSections.map((s) => [s.position, s]));

  // Resolve or create the linked growth track key.
  const currentTracks = await readGrowthTracks(db, candidateId);
  const existingTracks: GrowthTrackInput[] = (currentTracks?.tracks ?? []).map(
    ({ lastTouchedAt: _omit, ...rest }) => rest,
  );
  let trackKey: string;
  if (existingCourse) {
    trackKey = existingCourse.trackKey;
  } else {
    const matched = findMatchingTrackKey(existingTracks, snapshot.courseSlug, snapshot.title);
    if (matched) {
      trackKey = matched;
    } else {
      const used = new Set(await readGrowthKeysEverUsed(db, candidateId));
      trackKey = courseTrackKey(snapshot.courseSlug, used);
    }
  }

  // Build updated track milestones (growth_milestone allows positions 0..19) and next action.
  const nextSection = snapshot.sections.find((s) => !isSectionCompleted(s) && s.totalLectures > 0);
  const nextAction = nextSection
    ? {
        title: cleanText(nextSection.title, 200) || "Continue course",
        minutes: Math.min(90, Math.max(15, nextSection.durationMinutes ?? 30)),
      }
    : null;
  const milestones = snapshot.sections.slice(0, 20).map((s, idx) => {
    const prev = sectionByPos.get(idx);
    const done = isSectionCompleted(s);
    const doneOn = done
      ? prev?.completedAt
        ? prev.completedAt.toISOString().slice(0, 10)
        : today
      : null;
    return {
      title: cleanText(s.title, 200) || `Section ${idx + 1}`,
      doneOn,
    };
  });

  const existingIdx = existingTracks.findIndex((t) => t.key === trackKey);
  const updatedTracks = [...existingTracks];
  if (existingIdx >= 0) {
    const prev = updatedTracks[existingIdx];
    if (prev) {
      const nextStatus: GrowthTrackInput["status"] =
        percent >= 100 ? "done" : prev.status === "done" ? "active" : prev.status;
      updatedTracks[existingIdx] = {
        ...prev,
        status: nextStatus,
        next: nextAction ?? prev.next,
        ...(milestones.length > 0 ? { milestones } : {}),
      };
    }
  } else {
    updatedTracks.push({
      key: trackKey,
      name: cleanText(snapshot.title, 120) || "Udemy course",
      type: "course",
      status: percent >= 100 ? "done" : "active",
      priority: 4,
      target: null,
      untouchedDays: 7,
      next: nextAction,
      ...(milestones.length > 0 ? { milestones } : {}),
    });
  }
  await setGrowthTracks(db, { candidateId, tracks: updatedTracks });

  // Upsert course, sections, and newly unlocked skills in one transaction.
  const { courseId, newSkills } = await guarded("growth.udemy_sync", () =>
    inSpan(
      "growth.udemy_sync",
      {
        "northstar.growth.percent": percent,
        "northstar.growth.sections": totalSections,
        "northstar.growth.completed_sections": completedSections,
      },
      (span) =>
        db.transaction(async (tx) => {
          const [course] = await tx
            .insert(growthCourse)
            .values({
              candidateId,
              provider: "udemy",
              courseSlug: snapshot.courseSlug,
              courseUrl: snapshot.courseUrl,
              title: cleanText(snapshot.title, 200) || "Udemy course",
              trackKey,
              completedLectures,
              totalLectures,
              watchedMinutes,
              totalMinutes,
              percent,
              lastSyncedAt: now,
            })
            .onConflictDoUpdate({
              target: [growthCourse.candidateId, growthCourse.provider, growthCourse.courseSlug],
              set: {
                courseUrl: snapshot.courseUrl,
                title: cleanText(snapshot.title, 200) || "Udemy course",
                completedLectures,
                totalLectures,
                watchedMinutes,
                totalMinutes,
                percent,
                lastSyncedAt: now,
              },
            })
            .returning({ id: growthCourse.id });
          if (!course) throw new Error("growth_course upsert returned no row");

          // Update sections when present.
          if (snapshot.sections.length > 0) {
            for (let i = 0; i < snapshot.sections.length; i += 1) {
              const s = snapshot.sections[i];
              if (!s) continue;
              const prev = sectionByPos.get(i);
              const done = isSectionCompleted(s);
              const completedAt = done ? (prev?.completedAt ?? now) : null;
              const extractedNow = done && input.sectionSkills.has(i);
              const skillsExtractedAt = prev?.skillsExtractedAt ?? (extractedNow ? now : null);
              await tx
                .insert(growthCourseSection)
                .values({
                  candidateId,
                  courseId: course.id,
                  position: i,
                  title: cleanText(s.title, 200) || `Section ${i + 1}`,
                  completedLectures: s.completedLectures,
                  totalLectures: s.totalLectures,
                  durationMinutes: s.durationMinutes ?? null,
                  completedAt,
                  skillsExtractedAt,
                })
                .onConflictDoUpdate({
                  target: [growthCourseSection.courseId, growthCourseSection.position],
                  set: {
                    title: cleanText(s.title, 200) || `Section ${i + 1}`,
                    completedLectures: s.completedLectures,
                    totalLectures: s.totalLectures,
                    durationMinutes: s.durationMinutes ?? null,
                    completedAt,
                    skillsExtractedAt,
                  },
                });
            }
            await tx
              .delete(growthCourseSection)
              .where(
                and(
                  eq(growthCourseSection.candidateId, candidateId),
                  eq(growthCourseSection.courseId, course.id),
                  gte(growthCourseSection.position, snapshot.sections.length),
                ),
              );
          }

          // Read current resume skills so we don't prompt to re-add skills already on the resume.
          const [resumeSource] = await tx
            .select({ id: profileSource.id })
            .from(profileSource)
            .where(
              and(
                eq(profileSource.candidateId, candidateId),
                eq(profileSource.kind, "resume"),
                isNull(profileSource.supersededAt),
              ),
            )
            .limit(1);
          const resumeSkills = new Set<string>();
          if (resumeSource) {
            const rows = await tx
              .select({ name: skill.name })
              .from(skill)
              .where(eq(skill.sourceId, resumeSource.id));
            for (const r of rows) resumeSkills.add(r.name.trim().toLowerCase());
          }

          // Insert unlocked skills for completed sections.
          let insertedCount = 0;
          for (let i = 0; i < snapshot.sections.length; i += 1) {
            const s = snapshot.sections[i];
            if (!s || !isSectionCompleted(s)) continue;
            const extracted = input.sectionSkills.get(i);
            if (!extracted || extracted.length === 0) continue;
            const sectionTitle = cleanText(s.title, 200) || `Section ${i + 1}`;
            for (const item of extracted) {
              const clean = normalizeSkillName(item.name);
              if (!clean) continue;
              const lower = clean.toLowerCase();
              if (resumeSkills.has(lower)) continue;
              const inserted = await tx
                .insert(growthLearnedSkill)
                .values({
                  candidateId,
                  courseId: course.id,
                  sectionTitle,
                  name: clean,
                  lowerName: lower,
                  source: item.source,
                  status: "pending",
                  createdAt: now,
                })
                .onConflictDoNothing({
                  target: [growthLearnedSkill.candidateId, growthLearnedSkill.lowerName],
                })
                .returning({ id: growthLearnedSkill.id });
              if (inserted.length > 0) insertedCount += 1;
            }
          }

          await appendEvent(tx, span, {
            candidateId,
            aggregate: `growth_course:${course.id}`,
            type: "growth.course_synced",
            actor: "user",
            reason: "Synced Udemy course progress",
            payload: {
              courseId: course.id,
              completedLectures,
              totalLectures,
              percent,
              completedSections,
              totalSections,
              newSkills: insertedCount,
            },
            idempotencyKey: `growth-course-sync:${course.id}:${completedLectures}:${percent}:${now.getTime()}`,
            at: now,
          });

          return { courseId: course.id, newSkills: insertedCount };
        }),
    ),
  );

  // Record a growth check-in whenever lectures or completion percent advanced.
  const prevCompleted = existingCourse?.completedLectures ?? 0;
  const prevPercent = existingCourse?.percent ?? 0;
  const prevWatched = existingCourse?.watchedMinutes ?? 0;
  const progressed =
    completedLectures > prevCompleted ||
    percent > prevPercent ||
    (!existingCourse && completedLectures > 0);
  if (progressed) {
    const deltaLectures = Math.max(0, completedLectures - prevCompleted);
    const deltaWatched = watchedMinutes !== null ? Math.max(0, watchedMinutes - prevWatched) : 0;
    const minutes = Math.min(
      600,
      Math.max(1, deltaWatched > 0 ? deltaWatched : Math.max(5, Math.max(1, deltaLectures) * 10)),
    );
    const slugPart = snapshot.courseSlug.slice(0, 48);
    const idempotencyKey = `udemy:${slugPart}:${completedLectures}:${percent}`;
    await recordCheckIn(db, {
      candidateId,
      key: trackKey,
      minutes,
      percent,
      idempotencyKey,
      at: now,
    });
  }

  return {
    courseId,
    trackKey,
    percent,
    completedLectures,
    totalLectures,
    completedSections,
    totalSections,
    newSkills,
  };
}

export async function readUdemyCourses(
  db: Db,
  candidateId: CandidateId,
): Promise<UdemyCoursesRead> {
  return guarded("growth.udemy_read", async () => {
    const courseRows = await db
      .select()
      .from(growthCourse)
      .where(eq(growthCourse.candidateId, candidateId))
      .orderBy(desc(growthCourse.lastSyncedAt));

    const courseIds = courseRows.map((c) => c.id);
    const sectionRows =
      courseIds.length === 0
        ? []
        : await db
            .select()
            .from(growthCourseSection)
            .where(
              and(
                eq(growthCourseSection.candidateId, candidateId),
                inArray(growthCourseSection.courseId, courseIds),
              ),
            )
            .orderBy(asc(growthCourseSection.courseId), asc(growthCourseSection.position));

    const sectionsOf = new Map<string, StoredCourseSection[]>();
    for (const s of sectionRows) {
      const list = sectionsOf.get(s.courseId) ?? [];
      list.push({
        position: s.position,
        title: s.title,
        completedLectures: s.completedLectures,
        totalLectures: s.totalLectures,
        durationMinutes: s.durationMinutes,
        completedAt: s.completedAt,
      });
      sectionsOf.set(s.courseId, list);
    }

    const titleById = new Map(courseRows.map((c) => [c.id, c.title]));
    const skillRows = await db
      .select()
      .from(growthLearnedSkill)
      .where(eq(growthLearnedSkill.candidateId, candidateId))
      .orderBy(desc(growthLearnedSkill.createdAt));

    const statusOrder: Record<LearnedSkillStatus, number> = {
      pending: 0,
      added: 1,
      dismissed: 2,
    };
    const skills: StoredLearnedSkill[] = skillRows
      .map((s) => ({
        id: s.id,
        courseId: s.courseId,
        courseTitle: titleById.get(s.courseId) ?? "Udemy course",
        sectionTitle: s.sectionTitle,
        name: s.name,
        source: s.source as "rules" | "rules_model",
        status: s.status as LearnedSkillStatus,
        createdAt: s.createdAt,
        decidedAt: s.decidedAt,
      }))
      .sort((a, b) => statusOrder[a.status] - statusOrder[b.status]);

    const courses: StoredCourse[] = courseRows.map((c) => ({
      id: c.id,
      provider: "udemy",
      courseSlug: c.courseSlug,
      courseUrl: c.courseUrl,
      title: c.title,
      trackKey: c.trackKey,
      completedLectures: c.completedLectures,
      totalLectures: c.totalLectures,
      watchedMinutes: c.watchedMinutes,
      totalMinutes: c.totalMinutes,
      percent: c.percent,
      lastSyncedAt: c.lastSyncedAt,
      sections: sectionsOf.get(c.id) ?? [],
    }));

    return { courses, skills };
  });
}

export async function decideLearnedSkill(
  db: Db,
  input: {
    candidateId: CandidateId;
    skillId: string;
    decision: "add" | "dismiss";
    now?: Date;
  },
): Promise<
  { ok: true; status: "added" | "dismissed" } | { ok: false; error: { kind: "NotFound" } }
> {
  const now = input.now ?? new Date();
  const nextStatus = input.decision === "add" ? "added" : "dismissed";
  return guarded("growth.skill_decided", () =>
    inSpan("growth.skill_decided", { "northstar.growth.decision": nextStatus }, (span) =>
      db.transaction(async (tx) => {
        const [updated] = await tx
          .update(growthLearnedSkill)
          .set({ status: nextStatus, decidedAt: now })
          .where(
            and(
              eq(growthLearnedSkill.id, input.skillId),
              eq(growthLearnedSkill.candidateId, input.candidateId),
            ),
          )
          .returning({ id: growthLearnedSkill.id });
        if (!updated) return { ok: false as const, error: { kind: "NotFound" as const } };
        await appendEvent(tx, span, {
          candidateId: input.candidateId,
          aggregate: `growth_learned_skill:${updated.id}`,
          type: "growth.skill_decided",
          actor: "user",
          reason:
            nextStatus === "added"
              ? "Paul added a course skill to his profile"
              : "Paul dismissed a course skill",
          payload: { skillId: updated.id, status: nextStatus },
          idempotencyKey: `growth-skill-decided:${updated.id}:${nextStatus}:${now.getTime()}`,
          at: now,
        });
        return { ok: true as const, status: nextStatus };
      }),
    ),
  );
}
