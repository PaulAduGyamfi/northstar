import { CandidateId, type UdemyCourseSnapshot } from "@northstar/domain";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Db } from "./db.js";
import { readScoringProfile } from "./fit-write.js";
import { readCheckIns, readGrowthTracks } from "./growth-write.js";
import { profileSource, skill } from "./profile-schema.js";
import { domainEvent } from "./schema.js";
import { createTestDb, seedApplication } from "./test/pglite.js";
import {
  decideLearnedSkill,
  readCourseExtractionState,
  readUdemyCourses,
  syncUdemyCourse,
} from "./udemy-write.js";

const T1 = new Date("2026-12-10T10:00:00Z");
const T2 = new Date("2026-12-10T12:00:00Z");

let db: Db;
let close: () => Promise<void>;
let candidateId: CandidateId;

beforeEach(async () => {
  ({ db, close } = await createTestDb());
  const seeded = await seedApplication(db, "discovered");
  candidateId = CandidateId.parse(seeded.candidateId);
});

afterEach(async () => {
  await close();
});

const baseSnapshot = (overrides: Partial<UdemyCourseSnapshot> = {}): UdemyCourseSnapshot => ({
  courseUrl: "https://www.udemy.com/course/aws-architect-practice/learn/lecture/100",
  courseSlug: "aws-architect-practice",
  title: "AWS Solutions Architect Hands-On",
  completedLectures: 5,
  totalLectures: 10,
  watchedMinutes: 45,
  totalMinutes: 120,
  sections: [
    {
      position: 0,
      title: "Section 1: IAM and VPC Foundations",
      completedLectures: 5,
      totalLectures: 5,
      durationMinutes: 60,
      lectures: [],
    },
    {
      position: 1,
      title: "Section 2: Docker and Kubernetes on AWS",
      completedLectures: 0,
      totalLectures: 5,
      durationMinutes: 60,
      lectures: [],
    },
  ],
  ...overrides,
});

describe("syncUdemyCourse and learned skills", () => {
  it("creates a growth track, syncs milestones, logs a check-in, and unlocks skills from completed sections", async () => {
    const result = await syncUdemyCourse(db, {
      candidateId,
      snapshot: baseSnapshot(),
      sectionSkills: new Map([
        [
          0,
          [
            { name: "AWS", source: "rules" },
            { name: "VPC", source: "rules_model" },
          ],
        ],
      ]),
      now: T1,
    });

    expect(result.percent).toBe(50);
    expect(result.completedLectures).toBe(5);
    expect(result.totalLectures).toBe(10);
    expect(result.completedSections).toBe(1);
    expect(result.totalSections).toBe(2);
    expect(result.newSkills).toBe(2);

    const tracks = await readGrowthTracks(db, candidateId);
    expect(tracks?.tracks).toHaveLength(1);
    expect(tracks?.tracks[0]?.key).toBe(result.trackKey);
    expect(tracks?.tracks[0]?.status).toBe("active");
    expect(tracks?.tracks[0]?.next?.title).toBe("Section 2: Docker and Kubernetes on AWS");
    expect(tracks?.tracks[0]?.milestones).toEqual([
      { title: "Section 1: IAM and VPC Foundations", doneOn: "2026-12-10" },
      { title: "Section 2: Docker and Kubernetes on AWS", doneOn: null },
    ]);

    const checkIns = await readCheckIns(db, candidateId, new Date("2026-12-09T00:00:00Z"));
    expect(checkIns).toHaveLength(1);
    expect(checkIns[0]?.minutes).toBe(45);
    expect(checkIns[0]?.percent).toBe(50);

    const state = await readCourseExtractionState(db, candidateId, "aws-architect-practice");
    expect([...state.extractedPositions]).toEqual([0]);

    const read = await readUdemyCourses(db, candidateId);
    expect(read.courses).toHaveLength(1);
    expect(read.courses[0]?.sections).toHaveLength(2);
    expect(read.skills.map((s) => [s.name, s.status, s.source]).sort()).toEqual([
      ["AWS", "pending", "rules"],
      ["VPC", "pending", "rules_model"],
    ]);

    // Domain events never carry course titles or skill names.
    const events = await db.select().from(domainEvent);
    const syncEvent = events.find((e) => e.type === "growth.course_synced");
    expect(syncEvent).toBeDefined();
    expect(JSON.stringify(syncEvent?.payload)).not.toContain("AWS");
    expect(JSON.stringify(syncEvent?.payload)).not.toContain("IAM");
  });

  it("marks the track done at 100%, skips resume skills, and adds confirmed skills to readScoringProfile", async () => {
    // Seed a current resume with "AWS" already present.
    const [source] = await db
      .insert(profileSource)
      .values({
        candidateId,
        kind: "resume",
        fileName: "resume.pdf",
        textSha256: "b".repeat(64),
      })
      .returning({ id: profileSource.id });
    if (!source) throw new Error("source insert failed");
    await db.insert(skill).values({
      candidateId,
      sourceId: source.id,
      name: "AWS",
    });

    await syncUdemyCourse(db, {
      candidateId,
      snapshot: baseSnapshot(),
      sectionSkills: new Map([
        [
          0,
          [
            { name: "AWS", source: "rules" },
            { name: "VPC", source: "rules" },
          ],
        ],
      ]),
      now: T1,
    });

    // "AWS" was skipped because it's already on the resume; only "VPC" is pending.
    let read = await readUdemyCourses(db, candidateId);
    expect(read.skills.map((s) => s.name)).toEqual(["VPC"]);

    // Confirm VPC -> should appear in readScoringProfile immediately.
    const vpcId = read.skills[0]?.id;
    if (!vpcId) throw new Error("missing skill");
    const decision = await decideLearnedSkill(db, {
      candidateId,
      skillId: vpcId,
      decision: "add",
      now: T2,
    });
    expect(decision).toEqual({ ok: true, status: "added" });

    const profile = await readScoringProfile(db, candidateId);
    expect(profile?.skills).toEqual(["AWS", "VPC"]);

    // Advance course to 100% completion.
    const full = await syncUdemyCourse(db, {
      candidateId,
      snapshot: baseSnapshot({
        completedLectures: 10,
        watchedMinutes: 120,
        sections: [
          {
            position: 0,
            title: "Section 1: IAM and VPC Foundations",
            completedLectures: 5,
            totalLectures: 5,
            durationMinutes: 60,
            lectures: [],
          },
          {
            position: 1,
            title: "Section 2: Docker and Kubernetes on AWS",
            completedLectures: 5,
            totalLectures: 5,
            durationMinutes: 60,
            lectures: [],
          },
        ],
      }),
      sectionSkills: new Map([
        [
          1,
          [
            { name: "Docker", source: "rules" },
            { name: "Kubernetes", source: "rules" },
          ],
        ],
      ]),
      now: T2,
    });
    expect(full.percent).toBe(100);
    expect(full.newSkills).toBe(2);

    const tracks = await readGrowthTracks(db, candidateId);
    expect(tracks?.tracks[0]?.status).toBe("done");

    // Dismiss Docker -> stays out of readScoringProfile.
    read = await readUdemyCourses(db, candidateId);
    const docker = read.skills.find((s) => s.name === "Docker");
    if (!docker) throw new Error("missing docker");
    expect(
      await decideLearnedSkill(db, { candidateId, skillId: docker.id, decision: "dismiss" }),
    ).toEqual({ ok: true, status: "dismissed" });

    const profileAfter = await readScoringProfile(db, candidateId);
    expect(profileAfter?.skills).toEqual(["AWS", "VPC"]);
  });

  it("is idempotent on repeated syncs with no new progress", async () => {
    const first = await syncUdemyCourse(db, {
      candidateId,
      snapshot: baseSnapshot(),
      sectionSkills: new Map([[0, [{ name: "Terraform", source: "rules" }]]]),
      now: T1,
    });
    const second = await syncUdemyCourse(db, {
      candidateId,
      snapshot: baseSnapshot(),
      sectionSkills: new Map([[0, [{ name: "Terraform", source: "rules" }]]]),
      now: T2,
    });
    expect(second.courseId).toBe(first.courseId);
    expect(second.newSkills).toBe(0);

    const checkIns = await readCheckIns(db, candidateId, new Date("2026-12-09T00:00:00Z"));
    expect(checkIns).toHaveLength(1);
  });
});
