import { describe, expect, it } from "vitest";
import {
  courseTrackKey,
  extractSkillsFromSection,
  isSectionCompleted,
  normalizeSkillName,
  UdemyCourseSnapshot,
  udemyCompletion,
} from "./udemy.js";

describe("udemy domain helpers", () => {
  it("derives clean bounded track keys without collisions", () => {
    expect([
      courseTrackKey("aws-certified-solutions-architect-associate-saa-c03"),
      courseTrackKey("react-complete-guide", new Set(["udemy-react-complete-guide"])),
    ]).toEqual(["udemy-aws-certified-solutions-architect", "udemy-react-complete-guide-2"]);
  });

  it("computes completion percent from lectures or section totals", () => {
    expect(
      udemyCompletion({
        completedLectures: 0,
        totalLectures: 0,
        sections: [
          { completedLectures: 10, totalLectures: 10 },
          { completedLectures: 5, totalLectures: 10 },
        ],
      }),
    ).toEqual({ completedLectures: 15, totalLectures: 20, percent: 75 });
    expect(isSectionCompleted({ completedLectures: 10, totalLectures: 10 })).toBe(true);
    expect(isSectionCompleted({ completedLectures: 0, totalLectures: 0 })).toBe(false);
  });

  it("extracts concrete skills from completed sections without false positives", () => {
    expect(
      extractSkillsFromSection({
        courseTitle: "Ultimate AWS Certified Solutions Architect Associate",
        sectionTitle: "Section 5: Amazon EC2, Auto Scaling & Elastic Load Balancing",
        lectureTitles: ["Launching EC2 instances", "Configuring ALB health checks"],
      }),
    ).toEqual(["Amazon EC2", "Elastic Load Balancing", "Auto Scaling", "AWS"]);

    // Never false-matches "Go" inside "Google" or "C" inside "EC2".
    expect(
      extractSkillsFromSection({
        sectionTitle: "Intro to Google Docs formatting",
      }),
    ).toEqual([]);
  });

  it("validates Udemy course URLs and rejects non-Udemy URLs", () => {
    expect(
      UdemyCourseSnapshot.safeParse({
        courseSlug: "aws-saa",
        courseUrl: "https://www.udemy.com/course/aws-saa/learn/lecture/12345",
        title: "AWS Solutions Architect",
        completedLectures: 12,
        totalLectures: 100,
        sections: [
          { position: 0, title: "IAM & AWS CLI", completedLectures: 12, totalLectures: 12 },
        ],
      }).success,
    ).toBe(true);

    expect(
      UdemyCourseSnapshot.safeParse({
        courseSlug: "aws-saa",
        courseUrl: "https://evil.example.com/course/aws-saa/learn/lecture/1",
        title: "AWS Solutions Architect",
        completedLectures: 1,
        totalLectures: 10,
        sections: [],
      }).success,
    ).toBe(false);
    expect([normalizeSkillName("  Kubernetes  "), normalizeSkillName("a")]).toEqual([
      "Kubernetes",
      null,
    ]);
  });
});
