import { describe, expect, it } from "vitest";
import {
  courseProgressLine,
  formatMinutes,
  sectionStatusWords,
  skillDecisionWords,
  syncedAgoLine,
  UdemyCoursesBody,
  watchTimeLine,
} from "./udemy";

describe("Grow Udemy helpers", () => {
  it("formats lecture progress, watch time, and relative sync time", () => {
    expect(formatMinutes(45)).toBe("45 min");
    expect(formatMinutes(60)).toBe("1 hr");
    expect(formatMinutes(135)).toBe("2 hr 15 min");

    expect(courseProgressLine({ completedLectures: 12, totalLectures: 40, percent: 30 })).toBe(
      "12 of 40 lectures · 30%",
    );
    expect(courseProgressLine({ completedLectures: 1, totalLectures: 1, percent: 100 })).toBe(
      "1 of 1 lecture · 100%",
    );

    expect(watchTimeLine({ watchedMinutes: 90, totalMinutes: 240 })).toBe(
      "1 hr 30 min of 4 hr watched",
    );
    expect(watchTimeLine({ watchedMinutes: null, totalMinutes: 240 })).toBeNull();

    const now = new Date("2026-12-10T12:00:00Z");
    expect(syncedAgoLine("2026-12-10T11:59:30Z", now)).toBe("Synced just now");
    expect(syncedAgoLine("2026-12-10T11:45:00Z", now)).toBe("Synced 15 minutes ago");
    expect(syncedAgoLine("2026-12-10T09:00:00Z", now)).toBe("Synced 3 hours ago");
    expect(syncedAgoLine("2026-12-08T12:00:00Z", now)).toBe("Synced 2 days ago");
  });

  it("maps section states, skill decision messages, and validates response shape", () => {
    expect(sectionStatusWords({ completedLectures: 5, totalLectures: 5 })).toBe("Done");
    expect(sectionStatusWords({ completedLectures: 2, totalLectures: 5 })).toBe("In progress");
    expect(sectionStatusWords({ completedLectures: 0, totalLectures: 5 })).toBe("Not started");

    expect(skillDecisionWords(200, "add")).toBe("Added to your skills and Career DNA.");
    expect(skillDecisionWords(200, "dismiss")).toBe("Dismissed.");
    expect(skillDecisionWords(503, "add")).toBe("Couldn't save that right now. Try again.");

    const parsed = UdemyCoursesBody.parse({ courses: [], skills: [] });
    expect(parsed).toEqual({ courses: [], skills: [] });
  });
});
