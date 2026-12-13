import { describe, expect, it } from "vitest";
import {
  isUdemyCourseUrl,
  parseDurationMinutes,
  parseProgressPair,
  udemyFingerprint,
  udemyResultMessage,
  udemySlugFromUrl,
  udemySyncRequest,
} from "./udemy.js";

describe("Udemy URL and text helpers", () => {
  it("accepts only HTTPS Udemy course URLs", () => {
    expect(
      udemySlugFromUrl("https://www.udemy.com/course/aws-certified-architect/learn/lecture/123"),
    ).toBe("aws-certified-architect");
    expect(isUdemyCourseUrl("https://udemy.com/course/docker-mastery/learn/v4/overview")).toBe(
      true,
    );
    expect(isUdemyCourseUrl("http://www.udemy.com/course/docker-mastery/learn/lecture/1")).toBe(
      false,
    );
    expect(isUdemyCourseUrl("https://example.com/course/docker-mastery/learn/lecture/1")).toBe(
      false,
    );
  });

  it("parses Udemy duration formats and progress counts", () => {
    expect(parseDurationMinutes("1hr 20min")).toBe(80);
    expect(parseDurationMinutes("45min")).toBe(45);
    expect(parseDurationMinutes("2h 5m")).toBe(125);
    expect(parseDurationMinutes("1:05:30")).toBe(66);
    expect(parseDurationMinutes("no time")).toBeNull();

    expect(parseProgressPair("12 / 15 | 45min")).toEqual({ completed: 12, total: 15 });
    expect(parseProgressPair("42 of 120 complete")).toEqual({ completed: 42, total: 120 });
    expect(parseProgressPair("20 / 10")).toBeNull();
  });

  it("builds sync requests and plain-word result messages", () => {
    const snapshot = {
      courseSlug: "docker-mastery",
      courseUrl: "https://www.udemy.com/course/docker-mastery/learn/lecture/1",
      title: "Docker Mastery",
      completedLectures: 10,
      totalLectures: 20,
      watchedMinutes: 90,
      totalMinutes: 180,
      sections: [
        {
          position: 0,
          title: "Section 1: Containers",
          completedLectures: 10,
          totalLectures: 10,
          durationMinutes: 90,
          lectures: [],
        },
      ],
    };
    const req = udemySyncRequest(
      { apiOrigin: "http://127.0.0.1:4100", token: "k".repeat(32) },
      snapshot,
    );
    expect(req.url).toBe("http://127.0.0.1:4100/growth/udemy-sync");
    expect(req.init.method).toBe("POST");
    expect(udemyFingerprint(snapshot)).toBe("docker-mastery|10/20|10/10");

    expect(
      udemyResultMessage(200, {
        percent: 50,
        completedLectures: 10,
        totalLectures: 20,
        newSkills: 2,
      }),
    ).toBe("Synced: 50% (10 of 20 lectures). Found 2 new skills to review on Grow.");
    expect(udemyResultMessage(0, null)).toBe("Northstar isn't running right now.");
    expect(udemyResultMessage(401, null)).toBe(
      "Your extension key wasn't accepted. Check it in options.",
    );
  });
});
