import { z } from "zod";

// Types and plain-word formatters for synced Udemy courses and unlocked skills on /grow.

export const UdemySectionBody = z.object({
  position: z.number().int().min(0),
  title: z.string(),
  completedLectures: z.number().int().min(0),
  totalLectures: z.number().int().min(0),
  durationMinutes: z.number().int().min(0).nullable(),
  completedAt: z.string().nullable(),
});
export type UdemySectionBody = z.infer<typeof UdemySectionBody>;

export const UdemyCourseBody = z.object({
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
  sections: z.array(UdemySectionBody),
});
export type UdemyCourseBody = z.infer<typeof UdemyCourseBody>;

export const LearnedSkillBody = z.object({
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
export type LearnedSkillBody = z.infer<typeof LearnedSkillBody>;

export const UdemyCoursesBody = z.object({
  courses: z.array(UdemyCourseBody),
  skills: z.array(LearnedSkillBody),
});
export type UdemyCoursesBody = z.infer<typeof UdemyCoursesBody>;

export function formatMinutes(minutes: number): string {
  if (minutes < 60) return `${minutes} min`;
  const hrs = Math.floor(minutes / 60);
  const rem = minutes % 60;
  return rem === 0 ? `${hrs} hr` : `${hrs} hr ${rem} min`;
}

export function courseProgressLine(
  course: Pick<UdemyCourseBody, "completedLectures" | "totalLectures" | "percent">,
): string {
  const unit = course.totalLectures === 1 ? "lecture" : "lectures";
  return `${course.completedLectures} of ${course.totalLectures} ${unit} · ${course.percent}%`;
}

export function watchTimeLine(
  course: Pick<UdemyCourseBody, "watchedMinutes" | "totalMinutes">,
): string | null {
  if (course.watchedMinutes === null || course.totalMinutes === null || course.totalMinutes === 0) {
    return null;
  }
  return `${formatMinutes(course.watchedMinutes)} of ${formatMinutes(course.totalMinutes)} watched`;
}

export function syncedAgoLine(iso: string, now: Date): string {
  const then = Date.parse(iso);
  if (Number.isNaN(then)) return "Synced";
  const minutes = Math.max(0, Math.floor((now.getTime() - then) / 60_000));
  if (minutes < 1) return "Synced just now";
  if (minutes < 60) return minutes === 1 ? "Synced 1 minute ago" : `Synced ${minutes} minutes ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return hours === 1 ? "Synced 1 hour ago" : `Synced ${hours} hours ago`;
  const days = Math.floor(hours / 24);
  return days === 1 ? "Synced 1 day ago" : `Synced ${days} days ago`;
}

export function sectionStatusWords(
  section: Pick<UdemySectionBody, "completedLectures" | "totalLectures">,
): "Done" | "In progress" | "Not started" {
  if (section.totalLectures > 0 && section.completedLectures >= section.totalLectures) {
    return "Done";
  }
  if (section.completedLectures > 0) return "In progress";
  return "Not started";
}

export function skillDecisionWords(status: number, decision: "add" | "dismiss"): string {
  if (status >= 200 && status < 300) {
    return decision === "add" ? "Added to your skills and Career DNA." : "Dismissed.";
  }
  return "Couldn't save that right now. Try again.";
}
